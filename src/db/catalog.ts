import type { CatalogEntry, CatalogMeta, CatalogRow } from './types';
import { getDb, selectIn, withTransaction, type DbExecutor } from './database';
import { parseJsonArray } from '../lib/json';

/** Rows written per transaction during bulk import (keeps the write lock short). */
const UPSERT_CHUNK = 400;

function stringifyArr(arr: string[]): string {
  return JSON.stringify(arr ?? []);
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
  const db = await getDb();
  return db.getFirstAsync<CatalogRow>('SELECT * FROM catalog WHERE anitube_url = ?', [url]);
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
  const rows = await selectIn<CatalogRow>(
    urls,
    (placeholders) => `SELECT * FROM catalog WHERE anitube_url IN (${placeholders})`,
  );
  return new Map(rows.map((row) => [row.anitube_url, row]));
}

export async function getCatalogMeta(): Promise<CatalogMeta> {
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
  const db = await getDb();
  const row = await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) as c FROM catalog');
  const count = row?.c ?? 0;
  await setCatalogMeta({ entry_count: count });
  return count;
}

/** Whole catalog, unsorted (skips the ORDER BY name sort when order doesn't matter). */
export async function listAllCatalogEntries(): Promise<CatalogEntry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<CatalogRow>('SELECT * FROM catalog');
  return rows.map(catalogRowToEntry);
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
