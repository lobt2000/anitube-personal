import { dayTitle, localDayKey } from './day';

export type HistoryDay<T> = { key: string; title: string; data: T[] };

/** Split history (newest first) into local calendar days, keeping the order. */
export function groupHistory<T extends { opened_at: string }>(
  items: T[],
  now: number,
): HistoryDay<T>[] {
  const days: HistoryDay<T>[] = [];
  for (const item of items) {
    const ms = Date.parse(item.opened_at);
    const known = !Number.isNaN(ms);
    const key = known ? localDayKey(ms) : 'unknown';
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, title: known ? dayTitle(ms, now) : 'Раніше', data: [] };
      days.push(day);
    }
    day.data.push(item);
  }
  return days;
}
