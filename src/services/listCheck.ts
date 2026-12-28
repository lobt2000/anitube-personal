import { newsIdFromUrl, titleNewsId } from '../anitube/parser';
import type { SearchResult, TitleRow } from '../db/types';

/**
 * Update checks from the user's AniTube list pages: one page shows about ten
 * titles with "Серій: X з Y", so a whole list costs a few requests instead of
 * one per title (AniTube rate-limits by IP).
 */

export type ListCard = {
  newsId: string;
  /** The AniTube list it is on (/mylists/<nick>/<path>/). */
  path: string;
  episodesCurrent: number | null;
  episodesTotal: number | null;
};

export type ListPage = { items: SearchResult[]; hasNext: boolean };

/** Hard stop per list, far above any real list (~10 titles per page). */
export const LIST_PAGE_CAP = 60;

/** Episode counts from every page of the given lists, keyed by news id. */
export async function collectListCards(
  fetchPage: (path: string, page: number) => Promise<ListPage>,
  paths: readonly string[],
  pageCap = LIST_PAGE_CAP,
): Promise<Map<string, ListCard>> {
  const cards = new Map<string, ListCard>();
  for (const path of paths) {
    for (let page = 1; page <= pageCap; page++) {
      let result: ListPage;
      try {
        result = await fetchPage(path, page);
      } catch {
        // Logged out, offline or an empty list: those titles get a full check.
        break;
      }
      let added = 0;
      for (const item of result.items) {
        const newsId = newsIdFromUrl(item.url);
        if (!newsId || cards.has(newsId)) continue;
        cards.set(newsId, {
          newsId,
          path,
          episodesCurrent: item.episodesCurrent,
          episodesTotal: item.episodesTotal,
        });
        added += 1;
      }
      // Nothing new: past the end (the site repeats the last page).
      if (added === 0 || !result.hasNext) break;
    }
  }
  return cards;
}

/**
 * The dub the user watches is behind the title's released episodes, so its next one may
 * be out by now. Only the title's own page says so: list pages count any team's episode.
 */
export function awaitsDub(row: TitleRow, released: number): boolean {
  return row.track_json != null && row.dub_episodes > 0 && row.dub_episodes < released;
}

export type UpdatePlan = {
  /** Episode count already known from a list page. */
  fromList: { row: TitleRow; card: ListCard & { episodesCurrent: number } }[];
  /** Need their own page (not on a list page, or due for a full refresh). */
  fullFetch: TitleRow[];
};

/**
 * Split a scan: titles found on a list page take their count from it; the rest
 * get a full page. `fullRefreshBudget` titles from the list side also get a full
 * page each scan (oldest first), so «Схоже аніме», genres and posters stay fresh.
 * On top of that go up to `dubBudget` titles whose dub is behind, oldest first as well.
 * Both parts keep the scan order.
 */
export function planUpdateChecks(
  titles: TitleRow[],
  cards: Map<string, ListCard>,
  fullRefreshBudget: number,
  dubBudget = 0,
): UpdatePlan {
  const usable = new Map<number, ListCard & { episodesCurrent: number }>();
  titles.forEach((row) => {
    const newsId = titleNewsId(row);
    const card = newsId ? cards.get(newsId) : undefined;
    if (card && card.episodesCurrent != null && card.episodesCurrent > 0) {
      usable.set(row.id, { ...card, episodesCurrent: card.episodesCurrent });
    }
  });

  const oldestFirst = titles
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => usable.has(row.id))
    .sort((a, b) => {
      const at = a.row.last_full_check_at;
      const bt = b.row.last_full_check_at;
      if (at !== bt) {
        if (at == null) return -1;
        if (bt == null) return 1;
        return at < bt ? -1 : 1;
      }
      return a.index - b.index;
    })
    .map(({ row }) => row);
  const refresh = new Set(oldestFirst.slice(0, Math.max(0, fullRefreshBudget)).map((r) => r.id));
  oldestFirst
    .filter((r) => !refresh.has(r.id) && awaitsDub(r, usable.get(r.id)!.episodesCurrent))
    .slice(0, Math.max(0, dubBudget))
    .forEach((r) => refresh.add(r.id));

  const plan: UpdatePlan = { fromList: [], fullFetch: [] };
  for (const row of titles) {
    const card = usable.get(row.id);
    if (card && !refresh.has(row.id)) plan.fromList.push({ row, card });
    else plan.fullFetch.push(row);
  }
  return plan;
}

/**
 * Titles an update check filed under «Переглянуто» by mistake. Up to 1.2.0 a check
 * moved a «Переглядаю» title there once every episode was out, and never told
 * AniTube, so they are the ones still on the AniTube «Переглядаю» list with every
 * episode out.
 */
export function wronglyCompleted(
  titles: TitleRow[],
  cards: Map<string, ListCard>,
  watchingPath: string,
): TitleRow[] {
  return titles.filter((row) => {
    if (row.status !== 'completed') return false;
    const total = row.episodes_total;
    if (total == null || total <= 0 || row.episodes_current < total) return false;
    const newsId = titleNewsId(row);
    return newsId != null && cards.get(newsId)?.path === watchingPath;
  });
}
