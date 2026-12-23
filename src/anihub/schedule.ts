import type { AniHubAiringSlot, TitleRow } from '../db/types';
import { getAiringSchedule } from './client';
import { listMappedByAniHubIds } from './map';
import type { CalendarItem } from './calendar';
import type { TrackedAiring } from './schedulePriority';

export {
  AIRING_REMINDER_DELAY_MS,
  prioritizeTitlesBySchedule,
  reminderCandidates,
  type TrackedAiring,
} from './schedulePriority';

export async function fetchAiringScheduleSafe(): Promise<AniHubAiringSlot[]> {
  try {
    return await getAiringSchedule({ onlyUkrainian: true });
  } catch {
    return [];
  }
}

export async function matchScheduleToTitles(
  slots: AniHubAiringSlot[],
  titles: TitleRow[],
): Promise<TrackedAiring[]> {
  if (!slots.length || !titles.length) return [];
  const byUrl = new Map(titles.map((t) => [t.anitube_url, t]));
  const mapped = await listMappedByAniHubIds(slots.map((s) => s.anihubId));
  const out: TrackedAiring[] = [];
  for (const slot of slots) {
    const url = mapped.get(slot.anihubId);
    if (!url) continue;
    const title = byUrl.get(url);
    if (!title) continue;
    out.push({ slot, anitubeUrl: url, titleName: title.name });
  }
  return out;
}

/** Airing slots for the next ~14 days, annotated with local mapping + tracking. */
export async function loadAiringCalendar(trackedTitles: TitleRow[]): Promise<CalendarItem[]> {
  const slots = await getAiringSchedule({ onlyUkrainian: true });
  const mapped = await listMappedByAniHubIds(slots.map((s) => s.anihubId));
  const byUrl = new Map(trackedTitles.map((t) => [t.anitube_url, t]));
  return slots.map((slot) => {
    const url = mapped.get(slot.anihubId) ?? null;
    const title = url ? byUrl.get(url) : undefined;
    return {
      slot,
      anitubeUrl: url,
      tracked: title != null,
      name: title?.name ?? slot.titleUkrainian ?? slot.titleOriginal ?? `AniHub #${slot.anihubId}`,
    };
  });
}
