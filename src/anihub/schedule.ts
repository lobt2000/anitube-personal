import type { AniHubAiringSlot, TitleRow } from '../db/types';
import { getAiringSchedule } from './client';
import { listMappedByAniHubIds } from './map';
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
