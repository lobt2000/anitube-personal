import type { TitleRow } from '../db/types';

type Progress = Pick<TitleRow, 'watched_episode' | 'episodes_total' | 'status'>;

/**
 * Every episode of the whole series is watched, but the title is not in «Переглянуто» yet:
 * the moment to offer moving it. Unknown totals never count as finished.
 */
export function canFinish(t: Progress): boolean {
  if (t.status === 'completed' || t.status === 'finished') return false;
  return t.episodes_total != null && t.episodes_total > 0 && t.watched_episode >= t.episodes_total;
}

/** "5:07", "1:02:30". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Where the video was left ("серія 5 · 12:40") if that episode isn't finished, else the progress. */
export function leftOffLabel(
  t: Pick<
    TitleRow,
    'watched_episode' | 'episodes_current' | 'episodes_total' | 'play_episode' | 'play_time'
  >,
): string {
  if (t.play_time > 0 && t.play_episode > t.watched_episode) {
    return `серія ${t.play_episode} · ${clock(t.play_time)}`;
  }
  return progressLabel(t);
}

/** "серія 4 з 12", or "серій: 7 з 12" while nothing is marked as watched. */
export function progressLabel(
  t: Pick<TitleRow, 'watched_episode' | 'episodes_current' | 'episodes_total'>,
): string {
  const total = t.episodes_total ?? null;
  if (t.watched_episode > 0) return `серія ${t.watched_episode} з ${total ?? t.episodes_current}`;
  return `серій: ${t.episodes_current}${total != null ? ` з ${total}` : ''}`;
}
