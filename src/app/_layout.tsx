import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { getDb } from '../db/database';
import { registerBackgroundUpdates } from '../services/background';
import { configureAndroidChannel, ensureNotificationPermissions } from '../services/notifications';
import { checkAllTitlesForUpdates } from '../services/updater';
import { colors } from '../theme';

export default function RootLayout() {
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
        // Background tasks are best-effort on Android.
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
        <StatusBar style="light" />
      </View>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" />
        {/* Player covers the tab bar; tabs stay mounted underneath. */}
        <Stack.Screen name="watch" options={{ animation: 'slide_from_bottom' }} />
      </Stack>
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
