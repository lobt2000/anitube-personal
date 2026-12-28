import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { STATUS_LABELS } from '../anitube/lists';
import { EpisodesSheet } from '../components/EpisodesSheet';
import { EpisodeStepper } from '../components/EpisodeStepper';
import { FullscreenControls } from '../components/FullscreenControls';
import { OptionSheet } from '../components/OptionSheet';
import { PlayerBar } from '../components/PlayerBar';
import { addHistory, getTitleById, markTitleSeen, setWatchedEpisode } from '../db/database';
import type { TitleRow } from '../db/types';
import { USER_AGENT } from '../anitube/constants';
import { holdSiteRequests } from '../anitube/fetch';
import { titleNewsId } from '../anitube/parser';
import {
  PLAYER_BRIDGE_JS,
  parsePlayerMessage,
  progressFromSite,
  type WatchedMessage,
} from '../anitube/playerBridge';
import {
  PLAYER_CONTROLS_JS,
  parseControlsMessage,
  playerCommand,
} from '../anitube/playerControls';
import { usePlayerControls } from '../hooks/usePlayerControls';
import {
  describeHttpError,
  describeNetworkError,
  type LoadErrorInfo,
} from '../lib/webLoadError';
import { SLEEP_OPTIONS, SPEEDS, speedLabel } from '../lib/playerOptions';
import { canFinish } from '../lib/progress';
import { success } from '../services/haptics';
import { changeTitleStatus } from '../services/siteSync';
import { colors, spacing } from '../theme';

/**
 * While the player is on screen, the app's own AniTube requests (update scan) wait:
 * they share the phone's rate-limit budget with the page and its player.
 */
function useHoldSiteRequestsWhileActive() {
  useEffect(() => {
    let release: (() => void) | null = null;
    const sync = (state: string) => {
      if (state === 'active') {
        release ??= holdSiteRequests();
      } else {
        // In the background, let the scan run (the background task needs it).
        release?.();
        release = null;
      }
    };
    // Opened by a tap, so an unknown state means the app is in front.
    sync(AppState.currentState ?? 'active');
    const subscription = AppState.addEventListener('change', sync);
    return () => {
      subscription.remove();
      release?.();
    };
  }, []);
}

function lockOrientation(lock: ScreenOrientation.OrientationLock) {
  void ScreenOrientation.lockAsync(lock).catch(() => undefined);
}

/**
 * Landscape while the video is fullscreen, even with the phone's auto-rotate off;
 * portrait again when it leaves fullscreen and when the player closes.
 */
function useFullscreenOrientation() {
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current);
      lockOrientation(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    },
    [],
  );
  return useCallback((on: boolean) => {
    if (pending.current) clearTimeout(pending.current);
    // Entering: after react-native-webview's own switch to "unspecified" on fullscreen.
    pending.current = setTimeout(
      () => {
        pending.current = null;
        lockOrientation(
          on
            ? ScreenOrientation.OrientationLock.LANDSCAPE
            : ScreenOrientation.OrientationLock.PORTRAIT_UP,
        );
      },
      on ? 250 : 0,
    );
  }, []);
}

const KEEP_AWAKE_TAG = 'player';

/** Keep the screen on, unless the video is known to stand still. */
function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [on]);
}

const SPEED_OPTIONS = SPEEDS.map((value) => ({ value, label: speedLabel(value) }));

type Sheet = 'speed' | 'sleep' | 'episodes';

type Props = {
  titleId: number | null;
  url: string;
  name: string;
  onBack: () => void;
};

export function WatchScreen({ titleId, url, name, onBack }: Props) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadErrorInfo | null>(null);
  // Undefined while the row loads.
  const [title, setTitle] = useState<TitleRow | null | undefined>(
    titleId == null ? null : undefined,
  );
  const webRef = useRef<InstanceType<typeof WebView> | null>(null);
  const canGoBackRef = useRef(false);
  /** Latest «watched» mark from the site's player (see PLAYER_BRIDGE_JS). */
  const [siteMark, setSiteMark] = useState<WatchedMessage | null>(null);
  const appliedMark = useRef<WatchedMessage | null>(null);
  const fullscreenRef = useRef(false);
  const setFullscreenOrientation = useFullscreenOrientation();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  /** The video over the whole screen with the app's buttons on top (not the player's own fullscreen). */
  const [expanded, setExpanded] = useState(false);
  const run = useCallback((script: string) => webRef.current?.injectJavaScript(script), []);
  const player = usePlayerControls({ url, title, run });

  const expand = useCallback(
    (on: boolean) => {
      setExpanded(on);
      setFullscreenOrientation(on);
      run(playerCommand('expand', on));
    },
    [run, setFullscreenOrientation],
  );

  // The site's player marks an episode watched after 85% of it: move progress
  // forward to match. Waits for the title to load; each mark is applied once
  // (progress is capped at released episodes, so it may stay below the mark).
  useEffect(() => {
    if (!title || !siteMark || appliedMark.current === siteMark) return;
    appliedMark.current = siteMark;
    const newsId = titleNewsId(title);
    const next = progressFromSite(siteMark, newsId, title.watched_episode);
    if (next == null) return;
    void setWatchedEpisode(title.id, next).then((saved) =>
      setTitle((current) => (current ? { ...current, watched_episode: saved } : current)),
    );
  }, [title, siteMark]);

  useScreenOn(player.keepAwake);
  useHoldSiteRequestsWhileActive();

  const retry = () => {
    setLoadError(null);
    setLoading(true);
    webRef.current?.reload();
  };

  useEffect(() => {
    if (titleId == null) return;
    let cancelled = false;
    void (async () => {
      await markTitleSeen(titleId);
      await addHistory(titleId, 'opened');
      const row = await getTitleById(titleId);
      if (!cancelled) setTitle(row);
    })();
    return () => {
      cancelled = true;
    };
  }, [titleId]);

  /** «Не зараз» on the finished-series bar; it comes back the next time the title is opened. */
  const [finishDismissed, setFinishDismissed] = useState(false);

  const finishTitle = async () => {
    if (!title) return;
    await changeTitleStatus(title.id, 'completed');
    success();
    setTitle((current) => (current ? { ...current, status: 'completed' } : current));
  };

  const changeEpisode = async (episode: number) => {
    if (!title) return;
    const saved = await setWatchedEpisode(title.id, episode);
    setTitle({ ...title, watched_episode: saved });
  };

  // Android hardware back: step back inside the site first, then close the player
  // (without this, Back exits the whole app).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (fullscreenRef.current) {
        // Back leaves fullscreen first, like other video players.
        webRef.current?.injectJavaScript(
          '(document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document); true;',
        );
      } else if (expanded) {
        expand(false);
      } else if (canGoBackRef.current) {
        webRef.current?.goBack();
      } else {
        onBack();
      }
      return true;
    });
    return () => sub.remove();
  }, [onBack, expanded, expand]);

  const bar = player.tracks ? (
    <PlayerBar
      canSeek={player.canSeek}
      speed={player.speed}
      sleepOn={player.sleep !== 0}
      expanded={expanded}
      onSeek={player.seekBy}
      onSpeed={() => setSheet('speed')}
      onSleep={() => setSheet('sleep')}
      onEpisodes={() => setSheet('episodes')}
      onExpand={() => expand(!expanded)}
    />
  ) : null;

  return (
    <View
      style={[
        styles.container,
        expanded
          ? // Clear of the navigation bar and the camera, or they cover the player's own buttons.
            { paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: '#000' }
          : { paddingTop: insets.top },
      ]}
    >
      <StatusBar style="light" hidden={expanded} />
      <View style={[styles.topBar, expanded && styles.hidden]}>
        <Pressable onPress={onBack} hitSlop={12}>
          <Text style={styles.back}>← Назад</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {name}
        </Text>
        {title ? (
          // Progress lives here: the site's player is cross-origin, so episode
          // changes inside it can't be detected reliably.
          <EpisodeStepper
            compact
            watched={title.watched_episode}
            released={title.episodes_current}
            total={title.episodes_total}
            onChange={(ep) => void changeEpisode(ep)}
          />
        ) : null}
      </View>
      {title && canFinish(title) && !finishDismissed && !expanded ? (
        <View style={styles.finishBar}>
          <Text style={styles.finishText}>Усі серії переглянуто</Text>
          <Pressable onPress={() => void finishTitle()} hitSlop={8} accessibilityRole="button">
            <Text style={styles.finishAction}>У «{STATUS_LABELS.completed}»</Text>
          </Pressable>
          <Pressable
            onPress={() => setFinishDismissed(true)}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={styles.finishLater}>Не зараз</Text>
          </Pressable>
        </View>
      ) : null}
      {/* Overlays cover the page only, so «Назад» stays reachable. */}
      <View style={styles.webArea}>
        <WebView
          ref={webRef}
          source={{ uri: url }}
          // The real WebView's User-Agent plus the app's signature.
          applicationNameForUserAgent={USER_AGENT}
          onLoadStart={() => {
            setLoadError(null);
            player.reset();
            // The next page knows nothing of the video that filled the screen.
            if (expanded) expand(false);
          }}
          onLoadEnd={() => setLoading(false)}
          onError={(event) => {
            // Our overlay replaces the library's "Error loading page" view.
            event.preventDefault();
            setLoadError(describeNetworkError(event.nativeEvent.description));
          }}
          injectedJavaScript={PLAYER_BRIDGE_JS + PLAYER_CONTROLS_JS}
          onMessage={(event) => {
            const control = parseControlsMessage(event.nativeEvent.data);
            if (control) {
              player.onMessage(control);
              return;
            }
            const message = parsePlayerMessage(event.nativeEvent.data);
            if (message?.type === 'fullscreen') {
              fullscreenRef.current = message.on;
              setFullscreenOrientation(message.on || expanded);
            } else if (message?.type === 'watched' && titleId != null) {
              setSiteMark(message);
            } else if (message?.type === 'httpError') {
              setLoadError(describeHttpError(message.status));
            }
          }}
          onNavigationStateChange={(nav: WebViewNavigation) => {
            canGoBackRef.current = nav.canGoBack;
          }}
          allowsFullscreenVideo
          setSupportMultipleWindows={false}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          mediaPlaybackRequiresUserAction={false}
          style={styles.webview}
        />
        {loadError ? (
          <View style={[styles.overlay, styles.errorOverlay]}>
            <Text style={styles.errorTitle}>{loadError.title}</Text>
            <Text style={styles.errorDetail}>{loadError.detail}</Text>
            <Pressable
              onPress={retry}
              style={styles.retry}
              accessibilityRole="button"
              hitSlop={8}
            >
              <Text style={styles.retryText}>Спробувати ще</Text>
            </Pressable>
          </View>
        ) : loading ? (
          <View style={styles.overlay}>
            <ActivityIndicator color={colors.accent} size="large" />
          </View>
        ) : null}
        {expanded && bar ? <FullscreenControls>{bar}</FullscreenControls> : null}
      </View>
      {!expanded && bar ? (
        <View style={[styles.playerBar, { paddingBottom: insets.bottom }]}>{bar}</View>
      ) : null}
      <OptionSheet
        visible={sheet === 'speed'}
        title="Швидкість"
        options={SPEED_OPTIONS}
        value={player.speed}
        onSelect={(speed) => {
          player.setSpeed(speed);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'sleep'}
        title="Таймер сну"
        options={SLEEP_OPTIONS}
        value={player.sleep}
        onSelect={(option) => {
          player.setSleep(option);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      {player.tracks ? (
        <EpisodesSheet
          visible={sheet === 'episodes'}
          tracks={player.tracks.tracks}
          active={player.tracks.active}
          onSelect={player.select}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  hidden: {
    display: 'none',
  },
  playerBar: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  back: {
    color: colors.accent,
    fontWeight: '700',
  },
  title: {
    flex: 1,
    color: colors.text,
    fontWeight: '600',
  },
  finishBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    backgroundColor: colors.surfaceAlt,
  },
  finishText: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
  },
  finishAction: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  finishLater: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  webArea: {
    flex: 1,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15,20,25,0.35)',
  },
  errorOverlay: {
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  errorTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorDetail: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  retry: {
    marginTop: spacing.sm,
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  retryText: {
    color: colors.text,
    fontWeight: '700',
  },
});
