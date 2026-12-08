import type { AniHubAiringSlot, TitleRow } from '../db/types';

/** Prefer titles that air soon / just aired so AniTube scrape catches them first. */
const PRIORITY_PAST_MS = 6 * 60 * 60 * 1000;
const PRIORITY_FUTURE_MS = 48 * 60 * 60 * 1000;

/** Remind after JP air time so AniTube may already have the episode. */
export const AIRING_REMINDER_DELAY_MS = 45 * 60 * 1000;

export type TrackedAiring = {
  slot: AniHubAiringSlot;
  anitubeUrl: string;
  titleName: string;
};

export function prioritizeTitlesBySchedule(
  titles: TitleRow[],
  tracked: TrackedAiring[],
  now = Date.now(),
): TitleRow[] {
  const priority = new Map<string, number>();
  for (const item of tracked) {
    const delta = item.slot.airingAtMs - now;
    if (delta < -PRIORITY_PAST_MS || delta > PRIORITY_FUTURE_MS) continue;
    const score = Math.abs(delta);
    const prev = priority.get(item.anitubeUrl);
    if (prev == null || score < prev) priority.set(item.anitubeUrl, score);
  }
  if (!priority.size) return titles;
  return [...titles].sort((a, b) => {
    const ap = priority.has(a.anitube_url) ? 0 : 1;
    const bp = priority.has(b.anitube_url) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    const as = priority.get(a.anitube_url) ?? Number.POSITIVE_INFINITY;
    const bs = priority.get(b.anitube_url) ?? Number.POSITIVE_INFINITY;
    return as - bs || a.name.localeCompare(b.name, 'uk');
  });
}

/** Upcoming slots worth a local reminder (future air + buffer, or just-aired). */
export function reminderCandidates(
  tracked: TrackedAiring[],
  now = Date.now(),
): TrackedAiring[] {
  return tracked.filter((item) => {
    const fireAt = item.slot.airingAtMs + AIRING_REMINDER_DELAY_MS;
    if (fireAt < now - 30 * 60 * 1000) return false;
    if (fireAt > now + 7 * 24 * 60 * 60 * 1000) return false;
    return true;
  });
}
