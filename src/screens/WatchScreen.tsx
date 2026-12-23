import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { EpisodeStepper } from '../components/EpisodeStepper';
import { addHistory, getTitleById, markTitleSeen, setWatchedEpisode } from '../db/database';
import type { TitleRow } from '../db/types';
import { USER_AGENT } from '../anitube/constants';
import { colors, spacing } from '../theme';

type Props = {
  titleId: number | null;
  url: string;
  name: string;
  onBack: () => void;
};

export function WatchScreen({ titleId, url, name, onBack }: Props) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState<TitleRow | null>(null);
  const webRef = useRef<InstanceType<typeof WebView> | null>(null);
  const canGoBackRef = useRef(false);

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

  const changeEpisode = async (episode: number) => {
    if (!title) return;
    const saved = await setWatchedEpisode(title.id, episode);
    setTitle({ ...title, watched_episode: saved });
  };

  // Android hardware back: step back inside the site first, then close the player
  // (without this, Back exits the whole app).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBackRef.current) {
        webRef.current?.goBack();
      } else {
        onBack();
      }
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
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
      <WebView
        ref={webRef}
        source={{ uri: url }}
        userAgent={USER_AGENT}
        onLoadEnd={() => setLoading(false)}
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
      {loading ? (
        <View style={styles.overlay}>
          <ActivityIndicator color={colors.accent} size="large" />
        </View>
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
  back: {
    color: colors.accent,
    fontWeight: '700',
  },
  title: {
    flex: 1,
    color: colors.text,
    fontWeight: '600',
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
});
