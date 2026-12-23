export type OnboardingDecision = 'show' | 'skip' | 'mark_done';

/**
 * flag: stored `onboarding_done` value (null when never set).
 * An existing user (titles present, no flag) is marked done silently so they never see welcome.
 */
export function decideOnboarding(input: { flag: string | null; titleCount: number }): OnboardingDecision {
  if (input.flag === '1') return 'skip';
  if (input.titleCount > 0) return 'mark_done';
  return 'show';
}
