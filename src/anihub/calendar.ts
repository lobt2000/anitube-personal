/** Pure grouping for the airing calendar (no RN imports, unit-tested). */
import type { AniHubAiringSlot } from '../db/types';

export type CalendarItem = {
  slot: AniHubAiringSlot;
  /** AniTube URL when the AniHub title is mapped locally. */
  anitubeUrl: string | null;
  /** Tracked in one of the user's lists. */
  tracked: boolean;
  name: string;
};

export type CalendarDay = { key: string; title: string; data: CalendarItem[] };

function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayTitle(ms: number, now: number): string {
  const key = localDayKey(ms);
  if (key === localDayKey(now)) return 'Сьогодні';
  if (key === localDayKey(now + 86_400_000)) return 'Завтра';
  const s = new Date(ms).toLocaleDateString('uk-UA', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Sort by air time and group by local calendar day. Slots that aired more than
 * `pastMs` ago are dropped; tracked titles sort first within the same minute.
 */
export function groupCalendar(
  items: CalendarItem[],
  options: { now?: number; onlyTracked?: boolean; pastMs?: number } = {},
): CalendarDay[] {
  const now = options.now ?? Date.now();
  const pastMs = options.pastMs ?? 6 * 60 * 60 * 1000;
  const visible = items
    .filter((i) => i.slot.airingAtMs >= now - pastMs)
    .filter((i) => !options.onlyTracked || i.tracked)
    .sort(
      (a, b) =>
        a.slot.airingAtMs - b.slot.airingAtMs ||
        Number(b.tracked) - Number(a.tracked) ||
        a.name.localeCompare(b.name, 'uk'),
    );

  const days: CalendarDay[] = [];
  for (const item of visible) {
    const key = localDayKey(item.slot.airingAtMs);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, title: dayTitle(item.slot.airingAtMs, now), data: [] };
      days.push(day);
    }
    day.data.push(item);
  }
  return days;
}
