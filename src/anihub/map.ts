import { getCatalogByUrl } from '../db/catalog';
import { getDb, listTitles } from '../db/database';
import type {
  AniHubListItem,
  AniHubMapRow,
  AniHubMatchConfidence,
} from '../db/types';
import { getAnime, searchAnime } from './client';
import { BATCH_LIMIT, MAP_COOLDOWN_DAYS } from './constants';
import { pickConfidentMatch } from './match';

let schemaReady = false;

const META_COLUMNS: [string, string][] = [
  ['mal_id', 'INTEGER'],
  ['description', 'TEXT'],
  ['banner_url', 'TEXT'],
  ['poster_url', 'TEXT'],
  ['genres_json', 'TEXT'],
  ['has_ukrainian_dub', 'INTEGER'],
  ['meta_updated_at', 'TEXT'],
];

export async function ensureAniHubMapSchema(): Promise<void> {
  if (schemaReady) return;
  const db = await getDb();
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS anihub_map (
      anitube_url TEXT PRIMARY KEY NOT NULL,
      anihub_id INTEGER,
      mal_id INTEGER,
      matched_name TEXT,
      confidence TEXT,
      description TEXT,
      banner_url TEXT,
      poster_url TEXT,
      genres_json TEXT,
      has_ukrainian_dub INTEGER,
      meta_updated_at TEXT,
      last_attempt_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_anihub_map_anihub_id ON anihub_map(anihub_id);
    CREATE INDEX IF NOT EXISTS idx_anihub_map_mal_id ON anihub_map(mal_id);
  `);
  const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(anihub_map)');
  const names = new Set(cols.map((c) => c.name));
  for (const [col, typ] of META_COLUMNS) {
    if (!names.has(col)) {
      await db.execAsync(`ALTER TABLE anihub_map ADD COLUMN ${col} ${typ}`);
    }
  }
  schemaReady = true;
}

export async function getAniHubMap(anitubeUrl: string): Promise<AniHubMapRow | null> {
  await ensureAniHubMapSchema();
  const db = await getDb();
  return db.getFirstAsync<AniHubMapRow>(
    'SELECT * FROM anihub_map WHERE anitube_url = ?',
    [anitubeUrl],
  );
}

function inCooldown(row: AniHubMapRow | null): boolean {
  if (!row || row.anihub_id != null) return false;
  if (!row.last_attempt_at) return false;
  const t = Date.parse(row.last_attempt_at);
  if (!Number.isFinite(t)) return false;
  return Date.now() - t < MAP_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
}

function genresFromItem(item: AniHubListItem): string | null {
  return item.genres.length ? JSON.stringify(item.genres) : null;
}

async function upsertMap(row: {
  anitubeUrl: string;
  anihubId: number | null;
  malId?: number | null;
  matchedName: string | null;
  confidence: AniHubMatchConfidence | null;
  description?: string | null;
  bannerUrl?: string | null;
  posterUrl?: string | null;
  genresJson?: string | null;
  hasUkrainianDub?: boolean | null;
  withMeta?: boolean;
}): Promise<void> {
  await ensureAniHubMapSchema();
  const db = await getDb();
  const now = new Date().toISOString();
  const metaAt = row.withMeta ? now : null;
  const dub =
    row.hasUkrainianDub == null ? null : row.hasUkrainianDub ? 1 : 0;
  await db.runAsync(
    `INSERT INTO anihub_map (
      anitube_url, anihub_id, mal_id, matched_name, confidence,
      description, banner_url, poster_url, genres_json, has_ukrainian_dub,
      meta_updated_at, last_attempt_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(anitube_url) DO UPDATE SET
      anihub_id = excluded.anihub_id,
      mal_id = COALESCE(excluded.mal_id, anihub_map.mal_id),
      matched_name = excluded.matched_name,
      confidence = excluded.confidence,
      description = COALESCE(excluded.description, anihub_map.description),
      banner_url = COALESCE(excluded.banner_url, anihub_map.banner_url),
      poster_url = COALESCE(excluded.poster_url, anihub_map.poster_url),
      genres_json = COALESCE(excluded.genres_json, anihub_map.genres_json),
      has_ukrainian_dub = COALESCE(excluded.has_ukrainian_dub, anihub_map.has_ukrainian_dub),
      meta_updated_at = COALESCE(excluded.meta_updated_at, anihub_map.meta_updated_at),
      last_attempt_at = excluded.last_attempt_at,
      updated_at = excluded.updated_at`,
    [
      row.anitubeUrl,
      row.anihubId,
      row.malId ?? null,
      row.matchedName,
      row.confidence,
      row.description ?? null,
      row.bannerUrl ?? null,
      row.posterUrl ?? null,
      row.genresJson ?? null,
      dub,
      metaAt,
      now,
      now,
    ],
  );
}

/** Fill empty AniTube catalog / title fields from AniHub (never overwrite scrape). */
export async function applyAniHubEnrichmentToLocal(
  anitubeUrl: string,
  item: AniHubListItem,
): Promise<boolean> {
  const db = await getDb();
  let changed = false;

  const cat = await getCatalogByUrl(anitubeUrl);
  if (cat) {
    const genresJson =
      item.genres.length &&
      (!cat.categories_json || cat.categories_json === '[]')
        ? JSON.stringify(item.genres)
        : null;
    const poster = !cat.poster_url && item.poster_url ? item.poster_url : null;
    const description =
      !cat.description && item.description ? item.description : null;
    const dubLabel =
      !cat.dub_sub_label && item.has_ukrainian_dub ? 'UA дуб' : null;
    if (genresJson || poster || description || dubLabel) {
      await db.runAsync(
        `UPDATE catalog SET
          poster_url = COALESCE(?, poster_url),
          description = COALESCE(?, description),
          categories_json = CASE
            WHEN categories_json IS NULL OR categories_json = '[]' THEN COALESCE(?, categories_json)
            ELSE categories_json
          END,
          dub_sub_label = COALESCE(?, dub_sub_label)
         WHERE anitube_url = ?`,
        [poster, description, genresJson, dubLabel, anitubeUrl],
      );
      changed = true;
    }
  }

  const title = await db.getFirstAsync<{
    poster_url: string | null;
    genres_json: string;
  }>('SELECT poster_url, genres_json FROM titles WHERE anitube_url = ?', [
    anitubeUrl,
  ]);
  if (title) {
    const genresJson =
      item.genres.length && (!title.genres_json || title.genres_json === '[]')
        ? JSON.stringify(item.genres)
        : null;
    const poster = !title.poster_url && item.poster_url ? item.poster_url : null;
    if (genresJson || poster) {
      await db.runAsync(
        `UPDATE titles SET
          poster_url = COALESCE(?, poster_url),
          genres_json = CASE
            WHEN genres_json IS NULL OR genres_json = '[]' THEN COALESCE(?, genres_json)
            ELSE genres_json
          END
         WHERE anitube_url = ?`,
        [poster, genresJson, anitubeUrl],
      );
      changed = true;
    }
  }

  return changed;
}

async function storeMatch(
  anitubeUrl: string,
  item: AniHubListItem,
  confidence: AniHubMatchConfidence,
): Promise<void> {
  const hasMeta =
    !!item.description ||
    !!item.banner_url ||
    !!item.poster_url ||
    item.genres.length > 0 ||
    item.has_ukrainian_dub != null;
  await upsertMap({
    anitubeUrl,
    anihubId: item.id,
    malId: item.mal_id,
    matchedName: item.title_ukrainian ?? item.title_original ?? item.title_english,
    confidence,
    description: item.description,
    bannerUrl: item.banner_url,
    posterUrl: item.poster_url,
    genresJson: genresFromItem(item),
    hasUkrainianDub: item.has_ukrainian_dub,
    withMeta: hasMeta,
  });
  await applyAniHubEnrichmentToLocal(anitubeUrl, item);
}

export async function resolveAniHubId(input: {
  anitubeUrl: string;
  name: string;
  year?: number | null;
  type?: string | null;
  malId?: number | null;
}): Promise<number | null> {
  await ensureAniHubMapSchema();
  const existing = await getAniHubMap(input.anitubeUrl);
  if (existing?.anihub_id != null) return existing.anihub_id;
  if (inCooldown(existing)) return null;

  try {
    const candidates = await searchAnime(input.name, 10);
    const picked = pickConfidentMatch(input.name, candidates, {
      year: input.year,
      type: input.type,
      malId: input.malId ?? existing?.mal_id ?? null,
    });
    if (!picked) {
      await upsertMap({
        anitubeUrl: input.anitubeUrl,
        anihubId: null,
        matchedName: null,
        confidence: null,
      });
      return null;
    }

    await storeMatch(input.anitubeUrl, picked.item, picked.confidence);
    return picked.item.id;
  } catch {
    return existing?.anihub_id ?? null;
  }
}

/** Refresh description/banner/genres/dub for an already-mapped title. */
export async function enrichMappedTitle(
  anitubeUrl: string,
): Promise<boolean> {
  await ensureAniHubMapSchema();
  const row = await getAniHubMap(anitubeUrl);
  if (row?.anihub_id == null) return false;
  try {
    const item = await getAnime(row.anihub_id);
    if (!item) return false;
    await storeMatch(
      anitubeUrl,
      item,
      (row.confidence as AniHubMatchConfidence | null) ?? 'exact',
    );
    return true;
  } catch {
    return false;
  }
}

export async function listMappedByAniHubIds(
  ids: number[],
): Promise<Map<number, string>> {
  await ensureAniHubMapSchema();
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(',');
  const rows = await db.getAllAsync<{ anihub_id: number; anitube_url: string }>(
    `SELECT anihub_id, anitube_url FROM anihub_map
     WHERE anihub_id IS NOT NULL AND anihub_id IN (${placeholders})`,
    ids,
  );
  for (const row of rows) out.set(row.anihub_id, row.anitube_url);
  return out;
}

export async function listAniHubMapsByUrls(
  urls: string[],
): Promise<Map<string, AniHubMapRow>> {
  await ensureAniHubMapSchema();
  const out = new Map<string, AniHubMapRow>();
  if (!urls.length) return out;
  const db = await getDb();
  const placeholders = urls.map(() => '?').join(',');
  const rows = await db.getAllAsync<AniHubMapRow>(
    `SELECT * FROM anihub_map WHERE anitube_url IN (${placeholders})`,
    urls,
  );
  for (const row of rows) out.set(row.anitube_url, row);
  return out;
}

export async function runAniHubMapBatch(
  limit = BATCH_LIMIT,
): Promise<{ attempted: number; mapped: number; enriched: number }> {
  await ensureAniHubMapSchema();
  const titles = await listTitles('all');
  let attempted = 0;
  let mapped = 0;
  let enriched = 0;

  for (const title of titles) {
    if (attempted >= limit) break;
    const row = await getAniHubMap(title.anitube_url);

    if (row?.anihub_id != null) {
      if (!row.meta_updated_at || !row.description) {
        attempted += 1;
        if (await enrichMappedTitle(title.anitube_url)) enriched += 1;
      }
      continue;
    }
    if (inCooldown(row)) continue;

    const catalog = await getCatalogByUrl(title.anitube_url);
    attempted += 1;
    const id = await resolveAniHubId({
      anitubeUrl: title.anitube_url,
      name: title.name,
      year: catalog?.year ?? null,
      type: catalog?.anime_type ?? null,
      malId: row?.mal_id ?? null,
    });
    if (id != null) {
      mapped += 1;
      enriched += 1;
    }
  }

  return { attempted, mapped, enriched };
}
