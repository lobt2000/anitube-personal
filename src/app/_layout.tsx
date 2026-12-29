import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { getDb } from '../db/connection';
import { getSetting, setSetting } from '../db/settings';
import { countTitles } from '../db/titles';
import { decideOnboarding } from '../lib/onboardingGate';
import type { OnboardingDecision } from '../lib/onboardingGate';
import { OnboardingProvider, useOnboarding } from '../onboarding/OnboardingContext';
import { registerBackgroundUpdates } from '../services/background';
import { askNotificationsIfUndetermined, configureAndroidChannel } from '../services/notifications';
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

function RootStack() {
  const { onboarded } = useOnboarding();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Protected guard={onboarded}>
        <Stack.Screen name="(tabs)" />
        {/* Player covers the tab bar; tabs stay mounted underneath. */}
        <Stack.Screen name="watch" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen
          name="add"
          options={{ ...stackHeaderOptions, presentation: 'modal', title: 'Додати' }}
        />
        <Stack.Screen name="history" options={{ ...stackHeaderOptions, title: 'Історія' }} />
        <Stack.Screen name="hidden" options={{ ...stackHeaderOptions, title: 'Приховане' }} />
      </Stack.Protected>
      <Stack.Protected guard={!onboarded}>
        <Stack.Screen name="welcome" options={{ gestureEnabled: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [onboarded, setOnboarded] = useState(true);

  useEffect(() => {
    let cancelled = false;
    // Default 'skip' so a failure anywhere in boot never traps an existing user on welcome.
    let decision: OnboardingDecision = 'skip';
    (async () => {
      await getDb();
      // Decide before the first Stack render so neither group flashes.
      try {
        decision = decideOnboarding({
          flag: await getSetting('onboarding_done'),
          titleCount: await countTitles(),
        });
        if (decision === 'mark_done') await setSetting('onboarding_done', '1');
      } catch {
        decision = 'skip';
      }
      await configureAndroidChannel();
      // New users get the prompt from the welcome flow instead.
      if (decision !== 'show') await askNotificationsIfUndetermined();
      if (!cancelled) {
        setOnboarded(decision !== 'show');
        setReady(true);
      }
      // The first screen doesn't need it, so it no longer delays it.
      try {
        await registerBackgroundUpdates();
      } catch {
        // Background tasks are best-effort on Android.
      }
      void checkAllTitlesForUpdates({ notify: false }).catch(() => undefined);
    })().catch(() => {
      if (!cancelled) {
        setOnboarded(decision !== 'show');
        setReady(true);
      }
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
          <OnboardingProvider initialOnboarded={onboarded}>
            <RootStack />
          </OnboardingProvider>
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
