import { searchAnime as searchAniTube } from '../anitube/fetch';
import { titleNewsId } from '../anitube/parser';
import { getSetting, setSetting } from '../db/settings';
import type { AniHubAiringSlot, TitleRow } from '../db/types';
import type { CalendarItem } from './calendar';
import { linkAniHubTitle, listMappedByAniHubIds } from './map';
import type { TrackedAiring } from './schedulePriority';
import { pickAiringPage, sameTitle, searchName, titleKey } from './titleKey';

export {
  AIRING_REMINDER_DELAY_MS,
  prioritizeTitlesBySchedule,
  reminderCandidates,
  type TrackedAiring,
} from './schedulePriority';

const namesOf = (slot: AniHubAiringSlot) => [
  slot.titleUkrainian,
  slot.titleOriginal,
  slot.titleEnglish,
];

/** One slot per show: its earliest episode in the schedule. */
function shows(slots: AniHubAiringSlot[]): AniHubAiringSlot[] {
  const first = new Map<number, AniHubAiringSlot>();
  for (const slot of slots) {
    const known = first.get(slot.anihubId);
    if (!known || slot.episode < known.episode) first.set(slot.anihubId, slot);
  }
  return [...first.values()];
}

/** AniTube pages of the shows, by AniHub id: the known ones and tracked titles of the same name. */
async function pagesOf(
  slots: AniHubAiringSlot[],
  titles: TitleRow[],
): Promise<Map<number, string>> {
  const pages = await listMappedByAniHubIds(slots.map((s) => s.anihubId));
  const unknown = shows(slots).filter((s) => !pages.has(s.anihubId));
  if (!unknown.length) return pages;
  const keys = titles.map((title) => ({ title, key: titleKey([title.name]) }));
  for (const slot of unknown) {
    const key = titleKey(namesOf(slot));
    const same = keys.filter((k) => sameTitle(k.key, key));
    if (same.length !== 1) continue;
    const { anitube_url: url } = same[0].title;
    await linkAniHubTitle(url, slot.anihubId, slot.titleUkrainian, 'exact');
    pages.set(slot.anihubId, url);
  }
  return pages;
}

export async function matchScheduleToTitles(
  slots: AniHubAiringSlot[],
  titles: TitleRow[],
): Promise<TrackedAiring[]> {
  if (!slots.length || !titles.length) return [];
  const byUrl = new Map(titles.map((t) => [t.anitube_url, t]));
  const mapped = await pagesOf(slots, titles);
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

/** Airing slots, annotated with their AniTube page and tracking. */
export async function annotateSchedule(
  slots: AniHubAiringSlot[],
  trackedTitles: TitleRow[],
): Promise<CalendarItem[]> {
  const mapped = await pagesOf(slots, trackedTitles);
  const byUrl = new Map(trackedTitles.map((t) => [t.anitube_url, t]));
  return slots.map((slot) => {
    const url = mapped.get(slot.anihubId) ?? null;
    const title = url ? byUrl.get(url) : undefined;
    return {
      slot,
      anitubeUrl: url,
      tracked: title != null,
      titleId: title?.id ?? null,
      name: title?.name ?? slot.titleUkrainian ?? slot.titleOriginal ?? `AniHub #${slot.anihubId}`,
    };
  });
}

/** Shows AniTube did not have, by AniHub id, with the time of the search. */
const NOT_FOUND_KEY = 'schedule_not_on_anitube_v1';
const SEARCH_AGAIN_MS = 3 * 24 * 60 * 60 * 1000;

async function loadNotFound(now: number): Promise<Record<string, number>> {
  try {
    const stored = JSON.parse((await getSetting(NOT_FOUND_KEY)) ?? '{}') as Record<string, number>;
    return Object.fromEntries(
      Object.entries(stored).filter(([, at]) => at <= now && now - at < SEARCH_AGAIN_MS),
    );
  } catch {
    return {};
  }
}

/** Search AniTube by the original name: the Ukrainian ones often differ between the sites. */
async function findPage(slot: AniHubAiringSlot): Promise<string | null> {
  const queries = [slot.titleOriginal, slot.titleUkrainian]
    .filter((name): name is string => !!name)
    .map(searchName);
  for (const query of new Set(queries)) {
    const results = await searchAniTube(query, { urgent: false });
    if (results.length) return pickAiringPage(namesOf(slot), slot.episode, results)?.url ?? null;
  }
  return null;
}

let searching: Promise<number> | null = null;

/**
 * Find the AniTube pages of shows that have none yet, one search after another. Returns
 * how many were found; `onFound` runs after each. Concurrent callers share one run.
 */
export function findAiringOnAniTube(
  slots: AniHubAiringSlot[],
  titles: TitleRow[],
  options: { limit?: number; onFound?: () => void } = {},
): Promise<number> {
  searching ??= (async () => {
    const pages = await pagesOf(slots, titles);
    const notFound = await loadNotFound(Date.now());
    const wanted = shows(slots)
      .filter((s) => !pages.has(s.anihubId) && !(s.anihubId in notFound))
      .slice(0, options.limit);
    const tracked = new Map(titles.map((t) => [titleNewsId(t), t.anitube_url]));
    let found = 0;
    for (const slot of wanted) {
      const url = await findPage(slot);
      if (url) {
        // The user's title may be stored under an older address of the same page.
        const own = tracked.get(titleNewsId({ news_id: null, anitube_url: url })) ?? url;
        await linkAniHubTitle(own, slot.anihubId, slot.titleUkrainian, 'disambiguated');
        found += 1;
        options.onFound?.();
      } else {
        notFound[slot.anihubId] = Date.now();
        await setSetting(NOT_FOUND_KEY, JSON.stringify(notFound));
      }
    }
    return found;
  })().finally(() => {
    searching = null;
  });
  return searching;
}
