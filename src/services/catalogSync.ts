import { fetchCatalogPage } from '../anitube/fetch';
import {
  getCatalogMeta,
  refreshCatalogEntryCount,
  setCatalogMeta,
  upsertCatalogEntries,
} from '../db/catalog';
import { walkCatalogPages, type CatalogWalkResult } from './catalogWalk';

const HARD_PAGE_CAP = 40;

export type CatalogSyncProgress = {
  page: number;
  maxPage: number;
  inserted: number;
  changed: number;
  message: string;
};

export type CatalogSyncResult = CatalogWalkResult & { entryCount: number };

/** Incremental catalog update from the first pages only (see walkCatalogPages). */
export async function syncCatalogIncremental(options?: {
  onProgress?: (p: CatalogSyncProgress) => void;
  maxPages?: number;
}): Promise<CatalogSyncResult> {
  const meta = await getCatalogMeta();
  const result = await walkCatalogPages({
    maxPages: options?.maxPages ?? HARD_PAGE_CAP,
    fetchPage: fetchCatalogPage,
    save: upsertCatalogEntries,
    onPage: (page, { maxPage, inserted, changed }) =>
      options?.onProgress?.({
        page,
        maxPage: Math.max(maxPage, meta.max_page),
        inserted,
        changed,
        message: `Каталог: сторінка ${page}…`,
      }),
  });

  const entryCount = await refreshCatalogEntryCount();
  await setCatalogMeta({
    max_page: result.maxPage,
    last_incremental_at: new Date().toISOString(),
    entry_count: entryCount,
  });

  return { ...result, entryCount };
}
