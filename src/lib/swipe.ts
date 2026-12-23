import type { TitleRow } from '../db/types';

/** A released episode is still unwatched, so «+1» has something to count. */
export function canIncrement(t: Pick<TitleRow, 'watched_episode' | 'episodes_current'>): boolean {
  return t.episodes_current > t.watched_episode;
}

/** The title carries the NEW badge. */
export function canMarkSeen(t: Pick<TitleRow, 'has_unread'>): boolean {
  return t.has_unread === 1;
}
