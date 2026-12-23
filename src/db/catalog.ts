import type {
  CatalogEntry,
  CatalogMeta,
  CatalogRow,
  CatalogCompletion,
} from './types';
import { getDb, withTransaction, type DbExecutor } from './database';

export const CATALOG_ASSET_VERSION_KEY = 'catalog_asset_version';

/** Rows written per transaction during bulk import (keeps the write lock short). */
const UPSERT_CHUNK = 400;
/** SQLite's default max host parameters is 999; stay well below it. */
const IN_CHUNK = 500;

let catalogSchemaPromise: Promise<void> | null = null;

/** getDb() already creates these tables; this only guards very old installs, once. */
export function ensureCatalogSchema(): Promise<void> {
  if (!catalogSchemaPromise) {
    catalogSchemaPromise = createCatalogSchema().catch((error) => {
      catalogSchemaPromise = null;
      throw error;
    });
  }
  return catalogSchemaPromise;
}

async function createCatalogSchema(): Promise<void> {
  const db = await getDb();
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      news_id TEXT,
      anitube_url TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      poster_url TEXT,
      year INTEGER,
      episodes_current INTEGER NOT NULL DEFAULT 0,
      episodes_total INTEGER,
      completion TEXT NOT NULL DEFAULT 'unknown',
      categories_json TEXT NOT NULL DEFAULT '[]',
      translations_json TEXT NOT NULL DEFAULT '[]',
      voice_actors_json TEXT NOT NULL DEFAULT '[]',
      rating REAL,
      rating_count INTEGER,
      description TEXT,
      age_rating TEXT,
      anime_type TEXT,
      dub_sub_label TEXT,
      last_list_note TEXT,
      scraped_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_catalog_news_id ON catalog(news_id);
    CREATE INDEX IF NOT EXISTS idx_catalog_completion ON catalog(completion);
    CREATE TABLE IF NOT EXISTS catalog_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      max_page INTEGER NOT NULL DEFAULT 1,
      last_incremental_at TEXT,
      last_full_import_at TEXT,
      entry_count INTEGER NOT NULL DEFAULT 0,
      catalog_version TEXT
    );
    INSERT OR IGNORE INTO catalog_meta (id, max_page, entry_count) VALUES (1, 1, 0);
  `);
}

function stringifyArr(arr: string[]): string {
  return JSON.stringify(arr ?? []);
}

export function parseJsonArray(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function catalogRowToEntry(row: CatalogRow): CatalogEntry {
  return {
    newsId: row.news_id,
    url: row.anitube_url,
    name: row.name,
    posterUrl: row.poster_url,
    year: row.year,
    episodesCurrent: row.episodes_current,
    episodesTotal: row.episodes_total,
    completion: row.completion,
    categories: parseJsonArray(row.categories_json),
    translations: parseJsonArray(row.translations_json),
    voiceActors: parseJsonArray(row.voice_actors_json),
    rating: row.rating,
    ratingCount: row.rating_count,
    description: row.description,
    ageRating: row.age_rating,
    animeType: row.anime_type,
    dubSubLabel: row.dub_sub_label,
    lastListNote: row.last_list_note,
    scrapedAt: row.scraped_at,
  };
}

export function entryFingerprint(entry: CatalogEntry): string {
  return [
    entry.episodesCurrent,
    entry.episodesTotal ?? '',
    entry.completion,
    entry.rating ?? '',
    entry.lastListNote ?? '',
    entry.dubSubLabel ?? '',
    entry.categories.join(','),
    entry.translations.join(','),
  ].join('|');
}

export async function getCatalogByUrl(url: string): Promise<CatalogRow | null> {
  await ensureCatalogSchema();
  const db = await getDb();
  return db.getFirstAsync<CatalogRow>('SELECT * FROM catalog WHERE anitube_url = ?', [url]);
}

export async function upsertCatalogEntry(entry: CatalogEntry): Promise<{
  inserted: boolean;
  changed: boolean;
}> {
  await ensureCatalogSchema();
  const db = await getDb();
  const existing = await getCatalogByUrl(entry.url);
  return writeCatalogEntry(db, entry, existing);
}

async function writeCatalogEntry(
  db: DbExecutor,
  entry: CatalogEntry,
  existing: CatalogRow | null,
): Promise<{ inserted: boolean; changed: boolean }> {
  const categoriesJson = stringifyArr(entry.categories);
  const translationsJson = stringifyArr(entry.translations);
  const voiceJson = stringifyArr(entry.voiceActors);

  if (!existing) {
    await db.runAsync(
      `INSERT INTO catalog (
        news_id, anitube_url, name, poster_url, year,
        episodes_current, episodes_total, completion,
        categories_json, translations_json, voice_actors_json,
        rating, rating_count, description, age_rating,
        anime_type, dub_sub_label, last_list_note, scraped_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.newsId,
        entry.url,
        entry.name,
        entry.posterUrl,
        entry.year,
        entry.episodesCurrent,
        entry.episodesTotal,
        entry.completion,
        categoriesJson,
        translationsJson,
        voiceJson,
        entry.rating,
        entry.ratingCount,
        entry.description,
        entry.ageRating,
        entry.animeType,
        entry.dubSubLabel,
        entry.lastListNote,
        entry.scrapedAt,
      ],
    );
    return { inserted: true, changed: true };
  }

  const prev = catalogRowToEntry(existing);
  const changed = entryFingerprint(prev) !== entryFingerprint(entry);
  await db.runAsync(
    `UPDATE catalog SET
      news_id = COALESCE(?, news_id),
      name = ?, poster_url = COALESCE(?, poster_url),
      year = COALESCE(?, year),
      episodes_current = ?, episodes_total = ?, completion = ?,
      categories_json = ?, translations_json = ?, voice_actors_json = ?,
      rating = COALESCE(?, rating), rating_count = COALESCE(?, rating_count),
      description = COALESCE(?, description),
      age_rating = COALESCE(?, age_rating),
      anime_type = COALESCE(?, anime_type),
      dub_sub_label = COALESCE(?, dub_sub_label),
      last_list_note = COALESCE(?, last_list_note),
      scraped_at = ?
     WHERE id = ?`,
    [
      entry.newsId,
      entry.name,
      entry.posterUrl,
      entry.year,
      entry.episodesCurrent,
      entry.episodesTotal,
      entry.completion,
      categoriesJson,
      translationsJson,
      voiceJson,
      entry.rating,
      entry.ratingCount,
      entry.description,
      entry.ageRating,
      entry.animeType,
      entry.dubSubLabel,
      entry.lastListNote,
      entry.scrapedAt,
      existing.id,
    ],
  );
  return { inserted: false, changed };
}

export async function upsertCatalogEntries(entries: CatalogEntry[]): Promise<{
  inserted: number;
  changed: number;
  unchanged: number;
}> {
  let inserted = 0;
  let changed = 0;
  let unchanged = 0;
  if (!entries.length) return { inserted, changed, unchanged };

  // Last occurrence wins; duplicates would otherwise INSERT twice (UNIQUE violation).
  entries = [...new Map(entries.map((e) => [e.url, e])).values()];

  await ensureCatalogSchema();
  // One read for all existing rows instead of a SELECT per entry...
  const existing = await getCatalogRowsByUrls(entries.map((e) => e.url));

  // ...and batched transactions instead of one implicit commit (fsync) per row.
  // For the ~3.8k-row bundled import this is the difference between minutes and seconds.
  for (let i = 0; i < entries.length; i += UPSERT_CHUNK) {
    const chunk = entries.slice(i, i + UPSERT_CHUNK);
    await withTransaction(async (tx) => {
      for (const entry of chunk) {
        const r = await writeCatalogEntry(tx, entry, existing.get(entry.url) ?? null);
        if (r.inserted) inserted += 1;
        else if (r.changed) changed += 1;
        else unchanged += 1;
      }
    });
  }
  return { inserted, changed, unchanged };
}

async function getCatalogRowsByUrls(urls: string[]): Promise<Map<string, CatalogRow>> {
  const db = await getDb();
  const out = new Map<string, CatalogRow>();
  const unique = [...new Set(urls)];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const part = unique.slice(i, i + IN_CHUNK);
    const rows = await db.getAllAsync<CatalogRow>(
      `SELECT * FROM catalog WHERE anitube_url IN (${part.map(() => '?').join(',')})`,
      part,
    );
    for (const row of rows) out.set(row.anitube_url, row);
  }
  return out;
}

export async function getCatalogMeta(): Promise<CatalogMeta> {
  await ensureCatalogSchema();
  const db = await getDb();
  const row = await db.getFirstAsync<CatalogMeta>(
    'SELECT max_page, last_incremental_at, last_full_import_at, entry_count, catalog_version FROM catalog_meta WHERE id = 1',
  );
  return (
    row ?? {
      max_page: 1,
      last_incremental_at: null,
      last_full_import_at: null,
      entry_count: 0,
      catalog_version: null,
    }
  );
}

export async function setCatalogMeta(patch: Partial<CatalogMeta>): Promise<void> {
  await ensureCatalogSchema();
  const db = await getDb();
  const current = await getCatalogMeta();
  await db.runAsync(
    `UPDATE catalog_meta SET
      max_page = ?,
      last_incremental_at = ?,
      last_full_import_at = ?,
      entry_count = ?,
      catalog_version = ?
     WHERE id = 1`,
    [
      patch.max_page ?? current.max_page,
      patch.last_incremental_at !== undefined
        ? patch.last_incremental_at
        : current.last_incremental_at,
      patch.last_full_import_at !== undefined
        ? patch.last_full_import_at
        : current.last_full_import_at,
      patch.entry_count ?? current.entry_count,
      patch.catalog_version !== undefined
        ? patch.catalog_version
        : current.catalog_version,
    ],
  );
}

export async function refreshCatalogEntryCount(): Promise<number> {
  await ensureCatalogSchema();
  const db = await getDb();
  const row = await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) as c FROM catalog');
  const count = row?.c ?? 0;
  await setCatalogMeta({ entry_count: count });
  return count;
}

export async function listCatalog(options?: {
  completion?: CatalogCompletion | 'all';
  limit?: number;
  offset?: number;
}): Promise<CatalogRow[]> {
  await ensureCatalogSchema();
  const db = await getDb();
  const limit = options?.limit ?? 5000;
  const offset = options?.offset ?? 0;
  if (options?.completion && options.completion !== 'all') {
    return db.getAllAsync<CatalogRow>(
      `SELECT * FROM catalog WHERE completion = ? ORDER BY name ASC LIMIT ? OFFSET ?`,
      [options.completion, limit, offset],
    );
  }
  return db.getAllAsync<CatalogRow>(
    `SELECT * FROM catalog ORDER BY name ASC LIMIT ? OFFSET ?`,
    [limit, offset],
  );
}

/** Whole catalog, unsorted (skips the ORDER BY name sort when order doesn't matter). */
export async function listAllCatalogEntries(): Promise<CatalogEntry[]> {
  await ensureCatalogSchema();
  const db = await getDb();
  const rows = await db.getAllAsync<CatalogRow>('SELECT * FROM catalog');
  return rows.map(catalogRowToEntry);
}

export async function getCatalogUrls(): Promise<Set<string>> {
  await ensureCatalogSchema();
  const db = await getDb();
  const rows = await db.getAllAsync<{ anitube_url: string }>('SELECT anitube_url FROM catalog');
  return new Set(rows.map((r) => r.anitube_url));
}

export async function importCatalogEntries(
  entries: CatalogEntry[],
  version?: string,
): Promise<number> {
  await upsertCatalogEntries(entries);
  const count = await refreshCatalogEntryCount();
  await setCatalogMeta({
    last_full_import_at: new Date().toISOString(),
    entry_count: count,
    catalog_version: version ?? null,
  });
  return count;
}
