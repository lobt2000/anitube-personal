export const SITE_ORIGIN = 'https://anitube.in.ua';

/*
 * Terms AniTube's admins set for this app (README, «AniTube's terms»). Don't loosen
 * them: own User-Agent, one request per 2 s, background check at most every 30 min.
 */

/**
 * The app's own signature, so AniTube can tell it from scrapers. Never a browser's.
 * "Android" makes the site send its mobile pages, the ones the parser reads: on the
 * desktop version search finds nothing.
 */
export const USER_AGENT = 'AniTubePersonal/1.0 (Android; +https://github.com/lobt2000/anitube-personal)';

/** Minimum gap between the app's requests to AniTube. */
export const MIN_REQUEST_GAP_MS = 2000;

export const MIN_BACKGROUND_INTERVAL_MS = 30 * 60 * 1000;

/** The OS interval is inexact, so the task checks when it last ran too. */
export function isBackgroundCheckDue(lastRunAt: string | null, now: number): boolean {
  const elapsed = now - Date.parse(lastRunAt ?? '');
  // NaN: never ran. Negative: the clock was moved back.
  return !(elapsed >= 0 && elapsed < MIN_BACKGROUND_INTERVAL_MS);
}
