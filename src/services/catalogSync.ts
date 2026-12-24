import { fetchCatalogPage } from '../anitube/fetch';
import {
  getCatalogMeta,
  refreshCatalogEntryCount,
  setCatalogMeta,
  upsertCatalogEntries,
} from '../db/catalog';

const STABLE_PAGES_TO_STOP = 2;
const HARD_PAGE_CAP = 40;

export type CatalogSyncProgress = {
  page: number;
  maxPage: number;
  inserted: number;
  changed: number;
  message: string;
};

export type CatalogSyncResult = {
  pagesFetched: number;
  inserted: number;
  changed: number;
  unchanged: number;
  maxPage: number;
  entryCount: number;
};

/**
 * Incremental catalog update: walk page 1..K until two consecutive
 * unchanged pages, then stop. Also records site max_page growth.
 */
export async function syncCatalogIncremental(options?: {
  onProgress?: (p: CatalogSyncProgress) => void;
  maxPages?: number;
}): Promise<CatalogSyncResult> {
  const maxPages = options?.maxPages ?? HARD_PAGE_CAP;
  let inserted = 0;
  let changed = 0;
  let unchanged = 0;
  let pagesFetched = 0;
  let stableStreak = 0;
  let maxPage = 1;
  const meta = await getCatalogMeta();

  for (let page = 1; page <= maxPages; page++) {
    options?.onProgress?.({
      page,
      maxPage: Math.max(maxPage, meta.max_page),
      inserted,
      changed,
      message: `Каталог: сторінка ${page}…`,
    });

    const { entries, maxPage: siteMax } = await fetchCatalogPage(page);
    maxPage = Math.max(maxPage, siteMax);
    pagesFetched += 1;

    if (!entries.length) {
      stableStreak += 1;
      if (stableStreak >= STABLE_PAGES_TO_STOP) break;
      continue;
    }

    const stats = await upsertCatalogEntries(entries);
    inserted += stats.inserted;
    changed += stats.changed;
    unchanged += stats.unchanged;

    const pageHadUpdates = stats.inserted > 0 || stats.changed > 0;
    stableStreak = pageHadUpdates ? 0 : stableStreak + 1;
    if (stableStreak >= STABLE_PAGES_TO_STOP) break;
  }

  // If the site grew past our last known max, peek the new last pages once.
  if (maxPage > meta.max_page) {
    for (let page = meta.max_page + 1; page <= maxPage; page++) {
      options?.onProgress?.({
        page,
        maxPage,
        inserted,
        changed,
        message: `Нові сторінки каталогу: ${page}/${maxPage}…`,
      });
      const { entries } = await fetchCatalogPage(page);
      pagesFetched += 1;
      const stats = await upsertCatalogEntries(entries);
      inserted += stats.inserted;
      changed += stats.changed;
      unchanged += stats.unchanged;
    }
  }

  const entryCount = await refreshCatalogEntryCount();
  await setCatalogMeta({
    max_page: maxPage,
    last_incremental_at: new Date().toISOString(),
    entry_count: entryCount,
  });

  return {
    pagesFetched,
    inserted,
    changed,
    unchanged,
    maxPage,
    entryCount,
  };
}
