import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { getDb } from '../db/database';
import { registerBackgroundUpdates } from '../services/background';
import { configureAndroidChannel, ensureNotificationPermissions } from '../services/notifications';
import { checkAllTitlesForUpdates } from '../services/updater';
import { colors } from '../theme';

/** Header for stack screens opened above the tabs; matches the tabs header. */
const stackHeaderOptions = {
  headerShown: true,
  headerStyle: { backgroundColor: colors.bg },
  headerTintColor: colors.text,
  headerTitleStyle: { fontWeight: '700', fontSize: 22 },
  headerShadowVisible: false,
  headerBackButtonDisplayMode: 'minimal',
} as const;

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

  return (
    <GestureHandlerRootView style={styles.root}>
      {ready ? (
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
            <Stack.Screen
              name="add"
              options={{ ...stackHeaderOptions, presentation: 'modal', title: 'Додати' }}
            />
            <Stack.Screen name="history" options={{ ...stackHeaderOptions, title: 'Історія' }} />
          </Stack>
        </>
      ) : (
        <View style={styles.boot}>
          <ActivityIndicator color={colors.accent} size="large" />
          <StatusBar style="light" />
        </View>
      )}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  boot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
