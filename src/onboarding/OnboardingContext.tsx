import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { setSetting } from '../db/database';

type OnboardingValue = {
  onboarded: boolean;
  completeOnboarding: (opts?: { openAdd?: boolean }) => Promise<void>;
};

const OnboardingContext = createContext<OnboardingValue | null>(null);

/** Holds the first-run gate. `initialOnboarded` comes from the boot decision in the root layout. */
export function OnboardingProvider({
  initialOnboarded,
  children,
}: {
  initialOnboarded: boolean;
  children: ReactNode;
}) {
  const [onboarded, setOnboarded] = useState(initialOnboarded);
  const pendingAddRef = useRef(false);

  const completeOnboarding = useCallback(async (opts?: { openAdd?: boolean }) => {
    try {
      await setSetting('onboarding_done', '1');
    } catch {
      // Still let the user in; the gate re-decides from title count on the next launch.
    }
    pendingAddRef.current = !!opts?.openAdd;
    setOnboarded(true);
  }, []);

  // Push /add only after the guard flip has committed, so it lands on top of the tabs.
  useEffect(() => {
    if (!onboarded || !pendingAddRef.current) return;
    pendingAddRef.current = false;
    const t = setTimeout(() => router.push('/add'), 0);
    return () => clearTimeout(t);
  }, [onboarded]);

  const value = useMemo(() => ({ onboarded, completeOnboarding }), [onboarded, completeOnboarding]);
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingValue {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error('useOnboarding must be used inside OnboardingProvider');
  return ctx;
}
