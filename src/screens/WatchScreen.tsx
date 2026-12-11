import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { addHistory, markTitleSeen } from '../db/database';
import { USER_AGENT } from '../anitube/constants';
import { colors, spacing } from '../theme';

type Props = {
  titleId: number | null;
  url: string;
  name: string;
  onBack: () => void;
};

export function WatchScreen({ titleId, url, name, onBack }: Props) {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (titleId == null) return;
    void (async () => {
      await markTitleSeen(titleId);
      await addHistory(titleId, 'opened');
    })();
  }, [titleId]);

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <Pressable onPress={onBack} hitSlop={12}>
          <Text style={styles.back}>← Назад</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {name}
        </Text>
      </View>
      <WebView
        source={{ uri: url }}
        userAgent={USER_AGENT}
        onLoadEnd={() => setLoading(false)}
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
    paddingTop: 36,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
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