import { useEffect, useState } from 'react';
import { ActivityIndicator, StatusBar, StyleSheet, View } from 'react-native';
import { getDb } from './src/db/database';
import { AppShell } from './src/navigation/AppShell';
import { registerBackgroundUpdates } from './src/services/background';
import { configureAndroidChannel, ensureNotificationPermissions } from './src/services/notifications';
import { checkAllTitlesForUpdates } from './src/services/updater';
import { colors } from './src/theme';

export default function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await getDb();
      await configureAndroidChannel();
      await ensureNotificationPermissions();
      try {
        await registerBackgroundUpdates();
      } catch {
        // Background fetch is best-effort on Android.
      }
      if (!cancelled) setReady(true);
      void checkAllTitlesForUpdates({ notify: false }).catch(() => undefined);
    })().catch(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator color={colors.accent} size="large" />
        <StatusBar barStyle="light-content" />
      </View>
    );
  }

  return (
    <>
      <StatusBar barStyle="light-content" />
      <AppShell />
    </>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});