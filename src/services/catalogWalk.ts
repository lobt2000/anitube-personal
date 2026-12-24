const STABLE_PAGES_TO_STOP = 2;

export type CatalogWalkResult = {
  pagesFetched: number;
  inserted: number;
  changed: number;
  unchanged: number;
  /** Last page number the site links to; not a page we visit. */
  maxPage: number;
};

/**
 * Read catalog pages from the first one until two in a row bring nothing new, or
 * `maxPages`. New and updated titles are always on the first pages, and AniTube
 * asked us not to walk the whole catalog, so later pages are never requested.
 */
export async function walkCatalogPages<T>(options: {
  maxPages: number;
  fetchPage: (page: number) => Promise<{ entries: T[]; maxPage: number }>;
  save: (entries: T[]) => Promise<{ inserted: number; changed: number; unchanged: number }>;
  onPage?: (page: number, soFar: CatalogWalkResult) => void;
}): Promise<CatalogWalkResult> {
  const result = { pagesFetched: 0, inserted: 0, changed: 0, unchanged: 0, maxPage: 1 };
  let stableStreak = 0;

  for (let page = 1; page <= options.maxPages; page++) {
    options.onPage?.(page, result);
    const { entries, maxPage } = await options.fetchPage(page);
    result.maxPage = Math.max(result.maxPage, maxPage);
    result.pagesFetched += 1;

    let hadUpdates = false;
    if (entries.length) {
      const stats = await options.save(entries);
      result.inserted += stats.inserted;
      result.changed += stats.changed;
      result.unchanged += stats.unchanged;
      hadUpdates = stats.inserted > 0 || stats.changed > 0;
    }
    stableStreak = hadUpdates ? 0 : stableStreak + 1;
    if (stableStreak >= STABLE_PAGES_TO_STOP) break;
  }
  return result;
}
