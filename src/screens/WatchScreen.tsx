import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { LIST_DEFS, STATUS_LABELS } from '../anitube/lists';
import { EpisodePicker, EpisodesSheet } from '../components/EpisodesSheet';
import { EpisodeStepper } from '../components/EpisodeStepper';
import { FullscreenControls } from '../components/FullscreenControls';
import { ListButton } from '../components/ListButton';
import { NoticeBar } from '../components/NoticeBar';
import { NextEpisodeButton } from '../components/NextEpisodeButton';
import { OptionSheet } from '../components/OptionSheet';
import { PlayerBar } from '../components/PlayerBar';
import { PlayerLoading, PlayerProblem } from '../components/PlayerOverlay';
import { PlayerTopBar } from '../components/PlayerTopBar';
import { USER_AGENT } from '../anitube/constants';
import { PLAYER_BRIDGE_JS, parsePlayerMessage } from '../anitube/playerBridge';
import {
  PLAYER_CONTROLS_JS,
  parseControlsMessage,
  playerCommand,
  type TrackPosition,
} from '../anitube/playerControls';
import { extendShell, isSilentMessage } from '../anitube/playerShell';
import type { TitleStatus } from '../db/types';
import { usePlayerControls } from '../hooks/usePlayerControls';
import {
  useFullscreenOrientation,
  useHoldSiteRequestsWhileActive,
  useScreenOn,
} from '../hooks/usePlayerDevice';
import { usePlayerView, type PlayerView } from '../hooks/usePlayerView';
import { useWatchedTitle, type WatchedTitle } from '../hooks/useWatchedTitle';
import {
  describeHttpError,
  describeNetworkError,
  type LoadErrorInfo,
} from '../lib/webLoadError';
import { isExternalLink, isWebPage } from '../lib/webLinks';
import { SLEEP_OPTIONS, SPEEDS, speedLabel } from '../lib/playerOptions';
import { canFinish } from '../lib/progress';
import { colors, spacing } from '../theme';

const SPEED_OPTIONS = SPEEDS.map((value) => ({ value, label: speedLabel(value) }));

const LIST_OPTIONS = LIST_DEFS.map(({ status, label }) => ({ value: status, label }));

/** onShouldStartLoadWithRequest decides instead (see isWebPage). */
const ANY_ORIGIN = ['*'];

type Sheet = 'speed' | 'sleep' | 'episodes' | 'list';

type Props = {
  titleId: number | null;
  url: string;
  name: string;
  onBack: () => void;
};

export function WatchScreen(props: Props) {
  const { view, choose, openOnSite } = usePlayerView(props.titleId, props.url);
  const watched = useWatchedTitle(props.titleId, props.url);
  // Another page starts everything about the player anew.
  return (
    <Player
      key={view.kind}
      {...props}
      watched={watched}
      view={view}
      choose={choose}
      openOnSite={openOnSite}
    />
  );
}

type PlayerProps = Props &
  Pick<ReturnType<typeof usePlayerView>, 'choose' | 'openOnSite'> & {
    view: PlayerView;
    watched: WatchedTitle;
  };

function Player({
  url,
  name,
  onBack,
  watched,
  view,
  choose,
  openOnSite,
}: PlayerProps) {
  const insets = useSafeAreaInsets();
  const { title, setEpisode, setStatus, onSiteMark } = watched;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadErrorInfo | null>(null);
  /** Android closed the page's process (low memory, mostly). */
  const [crashed, setCrashed] = useState(false);
  const [webKey, setWebKey] = useState(0);
  /** The app's own page is open, but the player in it has not started. */
  const [silent, setSilent] = useState(false);
  const [noticeRead, setNoticeRead] = useState(false);
  const webRef = useRef<InstanceType<typeof WebView> | null>(null);
  const canGoBackRef = useRef(false);
  const fullscreenRef = useRef(false);
  const setFullscreenOrientation = useFullscreenOrientation();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  /** The video over the whole screen with the app's buttons on top (not the player's own fullscreen). */
  const [expanded, setExpanded] = useState(false);
  const run = useCallback((script: string) => webRef.current?.injectJavaScript(script), []);
  const player = usePlayerControls({
    url,
    title,
    start: view.kind === 'site' ? view.start : null,
    run,
  });
  const onApp = view.kind === 'app';
  const html = view.kind === 'app' ? view.html : null;
  const baseUrl = view.kind === 'app' ? view.baseUrl : undefined;
  // Only a new page may change it: another source loads the page again.
  const source = useMemo(
    () => (html != null ? { html, baseUrl } : { uri: url }),
    [html, baseUrl, url],
  );

  /** The whole list: players that need AniTube's page are here too, and open there. */
  const watchedEpisode = title?.watched_episode ?? 0;
  const tracks = useMemo(() => {
    const found = player.tracks?.tracks ?? [];
    if (view.kind !== 'app') return found;
    return view.tracks.map(({ id, labels, episodes }) => {
      const marks = found.find((t) => t.id === id)?.episodes;
      return {
        id,
        labels,
        // An episode watched in one dub is watched in all of them.
        episodes: episodes.map((e, i) => ({
          ...e,
          watched: marks?.[i]?.watched || (e.n > 0 && e.n <= watchedEpisode),
        })),
      };
    });
  }, [view, player.tracks, watchedEpisode]);

  // Episodes that came out since the list was saved go to the page while it plays.
  const pageReady = player.tracks != null;
  const newerTracks = view.kind === 'app' && view.newer ? view.tracks : null;
  useEffect(() => {
    if (pageReady && newerTracks) run(extendShell(newerTracks, watchedEpisode));
  }, [pageReady, newerTracks, watchedEpisode, run]);

  const { select } = player;
  const selectEpisode = useCallback(
    (position: TrackPosition) => {
      const inApp =
        view.kind !== 'app' || view.tracks.some((t) => t.id === position.id && t.embeddable);
      if (inApp) {
        setSilent(false);
        select(position);
      } else {
        openOnSite({ position, play: true });
      }
    },
    [view, select, openOnSite],
  );
  const currentOnSite = () =>
    player.tracks ? { position: player.tracks.active, play: false } : null;

  const expand = useCallback(
    (on: boolean) => {
      setExpanded(on);
      setFullscreenOrientation(on);
      run(playerCommand('expand', on));
    },
    [run, setFullscreenOrientation],
  );

  useScreenOn(player.keepAwake);
  useHoldSiteRequestsWhileActive(view.kind === 'site');

  const retry = () => {
    setLoadError(null);
    setLoading(true);
    // A crashed page cannot reload: it needs a new WebView.
    if (crashed) {
      setCrashed(false);
      setWebKey((key) => key + 1);
    } else {
      webRef.current?.reload();
    }
  };

  /** «Не зараз» on the finished-series bar; it comes back the next time the title is opened. */
  const [finishDismissed, setFinishDismissed] = useState(false);

  const [listChange, setListChange] = useState<'saving' | 'failed' | null>(null);
  const moveTo = async (status: TitleStatus) => {
    if (listChange === 'saving' || status === title?.status) return;
    setListChange('saving');
    try {
      await setStatus(status);
      setListChange(null);
    } catch {
      setListChange('failed');
    }
  };
  const listLabel =
    listChange === 'saving'
      ? 'Зберігаю…'
      : listChange === 'failed'
        ? 'Не вдалося зберегти. Спробувати ще'
        : title
          ? `Список: ${STATUS_LABELS[title.status]}`
          : 'Додати у список';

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

  const { next } = player;
  const bar = player.tracks ? (
    <PlayerBar
      canSeek={player.canSeek}
      speed={player.speed}
      sleepOn={player.sleep !== 0}
      expanded={expanded}
      onSeek={player.seekBy}
      onSpeed={() => setSheet('speed')}
      onSleep={() => setSheet('sleep')}
      onEpisodes={onApp ? undefined : () => setSheet('episodes')}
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
      <PlayerTopBar
        name={name}
        onBack={onBack}
        onApp={onApp}
        onSwitch={
          view.kind === 'loading'
            ? undefined
            : () => (onApp ? choose(false, currentOnSite()) : choose(true))
        }
        hidden={expanded}
      >
        {title ? (
          // Progress lives here: the site's player is cross-origin, so episode
          // changes inside it can't be detected reliably.
          <EpisodeStepper
            compact
            watched={title.watched_episode}
            released={title.episodes_current}
            total={title.episodes_total}
            onChange={(episode) => void setEpisode(episode)}
          />
        ) : null}
      </PlayerTopBar>
      {view.kind === 'site' && view.notice && !noticeRead && !expanded ? (
        <NoticeBar
          text={view.notice}
          dismiss={{ label: 'Зрозуміло', onPress: () => setNoticeRead(true) }}
        />
      ) : null}
      {title && canFinish(title) && !finishDismissed && !expanded ? (
        <NoticeBar
          text="Усі серії переглянуто"
          action={{ label: `У «${STATUS_LABELS.completed}»`, onPress: () => void moveTo('completed') }}
          dismiss={{ label: 'Не зараз', onPress: () => setFinishDismissed(true) }}
        />
      ) : null}
      {/* Overlays cover the page only, so «Назад» stays reachable. */}
      <View style={onApp && !expanded ? styles.videoArea : styles.webArea}>
        {view.kind === 'loading' ? null : (
          <WebView
            key={webKey}
            ref={webRef}
            source={source}
            // The real WebView's User-Agent plus the app's signature.
            applicationNameForUserAgent={USER_AGENT}
            onLoadStart={() => {
              setLoadError(null);
              player.reset();
              // The next page knows nothing of the video that filled the screen.
              if (expanded) expand(false);
            }}
            originWhitelist={ANY_ORIGIN}
            onShouldStartLoadWithRequest={(request) => {
              if (view.kind !== 'app') return isWebPage(request.url);
              if (request.url === view.baseUrl || request.url.startsWith('about:')) return true;
              // A link in the player (an ad's, mostly): it must not replace the app's page.
              if (isExternalLink(request.url)) {
                void Linking.openURL(request.url).catch(() => undefined);
              }
              return false;
            }}
            onLoadEnd={() => setLoading(false)}
            onError={(event) => {
              // Our overlay replaces the library's "Error loading page" view.
              event.preventDefault();
              setLoadError(describeNetworkError(event.nativeEvent.description));
            }}
            onRenderProcessGone={() => {
              if (expanded) expand(false);
              setCrashed(true);
              setLoadError({
                title: 'Плеєр зупинився',
                detail: 'Телефону, мабуть, забракло пам’яті.',
              });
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
              } else if (message?.type === 'toggleFullscreen') {
                expand(!expanded);
              } else if (message?.type === 'watched') {
                onSiteMark(message);
              } else if (message?.type === 'httpError') {
                setLoadError(describeHttpError(message.status));
              } else if (isSilentMessage(event.nativeEvent.data)) {
                setSilent(true);
              }
            }}
            onNavigationStateChange={(nav: WebViewNavigation) => {
              // On the app's own page only the player inside could go back: Back closes it.
              canGoBackRef.current = !onApp && nav.canGoBack;
            }}
            allowsFullscreenVideo
            setSupportMultipleWindows={false}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            mediaPlaybackRequiresUserAction={false}
            style={styles.webview}
          />
        )}
        {loadError ? (
          <PlayerProblem
            title={loadError.title}
            detail={loadError.detail}
            action={{ label: 'Спробувати ще', onPress: retry }}
          />
        ) : silent ? (
          <PlayerProblem
            title="Плеєр не відповідає"
            action={{
              label: 'Відкрити на сайті',
              onPress: () => {
                if (expanded) expand(false);
                openOnSite(currentOnSite());
              },
            }}
          />
        ) : loading ? (
          <PlayerLoading />
        ) : null}
        {expanded && bar ? <FullscreenControls>{bar}</FullscreenControls> : null}
        {expanded && next ? (
          <NextEpisodeButton label={next.label} onPress={() => player.select(next.position)} />
        ) : null}
      </View>
      {!expanded && bar ? (
        <View style={[styles.playerBar, { paddingBottom: onApp ? 0 : insets.bottom }]}>{bar}</View>
      ) : null}
      {onApp && !expanded ? (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: spacing.lg,
            paddingBottom: spacing.lg + insets.bottom,
          }}
        >
          <ListButton
            label={listLabel}
            listed={title != null}
            disabled={title === undefined || listChange === 'saving'}
            onPress={() => setSheet('list')}
          />
          {player.tracks ? (
            <EpisodePicker
              tracks={tracks}
              active={player.tracks.active}
              onSelect={selectEpisode}
            />
          ) : null}
        </ScrollView>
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
      <OptionSheet
        visible={sheet === 'list'}
        title="Список"
        options={LIST_OPTIONS}
        value={title?.status ?? null}
        onSelect={(status) => {
          setSheet(null);
          void moveTo(status);
        }}
        onClose={() => setSheet(null)}
      />
      {player.tracks ? (
        <EpisodesSheet
          visible={sheet === 'episodes'}
          tracks={tracks}
          active={player.tracks.active}
          onSelect={selectEpisode}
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
  playerBar: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  webArea: {
    flex: 1,
  },
  videoArea: {
    width: '100%',
    aspectRatio: 16 / 9,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});
