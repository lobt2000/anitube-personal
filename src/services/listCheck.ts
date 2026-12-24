import { newsIdFromUrl } from '../anitube/parser';
import type { SearchResult, TitleRow } from '../db/types';

/**
 * Update checks from the user's AniTube list pages: one page shows about ten
 * titles with "Серій: X з Y", so a whole list costs a few requests instead of
 * one per title (AniTube rate-limits by IP).
 */

export type ListCard = {
  newsId: string;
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
 * Both parts keep the scan order.
 */
export function planUpdateChecks(
  titles: TitleRow[],
  cards: Map<string, ListCard>,
  fullRefreshBudget: number,
): UpdatePlan {
  const usable = new Map<number, ListCard & { episodesCurrent: number }>();
  titles.forEach((row) => {
    const newsId = row.news_id || newsIdFromUrl(row.anitube_url);
    const card = newsId ? cards.get(newsId) : undefined;
    if (card && card.episodesCurrent != null && card.episodesCurrent > 0) {
      usable.set(row.id, { ...card, episodesCurrent: card.episodesCurrent });
    }
  });

  const refresh = new Set(
    titles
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
      .slice(0, Math.max(0, fullRefreshBudget))
      .map(({ row }) => row.id),
  );

  const plan: UpdatePlan = { fromList: [], fullFetch: [] };
  for (const row of titles) {
    const card = usable.get(row.id);
    if (card && !refresh.has(row.id)) plan.fromList.push({ row, card });
    else plan.fullFetch.push(row);
  }
  return plan;
}
