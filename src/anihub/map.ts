import { getCatalogByUrl } from '../db/catalog';
import { getDb, selectIn } from '../db/connection';
import type {
  AniHubListItem,
  AniHubMapRow,
  AniHubMatchConfidence,
} from '../db/types';
import { getAnime, searchAnime } from './client';
import { BATCH_LIMIT, MAP_COOLDOWN_DAYS } from './constants';
import { applyAniHubMapMigrations } from './mapSchema';
import { pickConfidentMatch } from './match';
import { searchName } from './titleKey';

let schemaReady = false;

async function ensureAniHubMapSchema(): Promise<void> {
  if (schemaReady) return;
  const db = await getDb();
  await applyAniHubMapMigrations({
    execAsync: (sql) => db.execAsync(sql),
    getAllAsync: <T>(sql: string) => db.getAllAsync<T>(sql),
  });
  schemaReady = true;
}

/** The database, with anihub_map migrated (lazily: a failure only breaks AniHub features). */
async function mapDb() {
  await ensureAniHubMapSchema();
  return getDb();
}

async function getAniHubMap(anitubeUrl: string): Promise<AniHubMapRow | null> {
  const db = await mapDb();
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
  const db = await mapDb();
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
async function applyAniHubEnrichmentToLocal(
  anitubeUrl: string,
  item: AniHubListItem,
): Promise<boolean> {
  const db = await getDb();
  const genres = genresFromItem(item);
  const isEmpty = (json: string | null) => !json || json === '[]';
  let changed = false;

  const cat = await getCatalogByUrl(anitubeUrl);
  if (cat) {
    const genresJson = isEmpty(cat.categories_json) ? genres : null;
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
          categories_json = COALESCE(?, categories_json),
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
    const genresJson = isEmpty(title.genres_json) ? genres : null;
    const poster = !title.poster_url && item.poster_url ? item.poster_url : null;
    if (genresJson || poster) {
      await db.runAsync(
        `UPDATE titles SET
          poster_url = COALESCE(?, poster_url),
          genres_json = COALESCE(?, genres_json)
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

async function resolveAniHubId(input: {
  anitubeUrl: string;
  name: string;
  year?: number | null;
  type?: string | null;
  malId?: number | null;
}): Promise<number | null> {
  const existing = await getAniHubMap(input.anitubeUrl);
  if (existing?.anihub_id != null) return existing.anihub_id;
  if (inCooldown(existing)) return null;

  try {
    const candidates = await searchAnime(searchName(input.name), 20);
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

/** Remember that an AniTube page is this AniHub title. The rest is read later (see the batch). */
export async function linkAniHubTitle(
  anitubeUrl: string,
  anihubId: number,
  matchedName: string | null,
  confidence: AniHubMatchConfidence,
): Promise<void> {
  const db = await mapDb();
  // What is stored for another AniHub title does not describe this one.
  await db.runAsync('DELETE FROM anihub_map WHERE anitube_url = ? AND anihub_id <> ?', [
    anitubeUrl,
    anihubId,
  ]);
  await upsertMap({ anitubeUrl, anihubId, matchedName, confidence });
}

/** Refresh description/banner/genres/dub for an already-mapped title. */
async function enrichMappedTitle(
  anitubeUrl: string,
): Promise<boolean> {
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
  const rows = await selectIn<{ anihub_id: number; anitube_url: string }>(
    ids,
    (placeholders) => `SELECT anihub_id, anitube_url FROM anihub_map
     WHERE anihub_id IS NOT NULL AND anihub_id IN (${placeholders})`,
  );
  return new Map(rows.map((row) => [row.anihub_id, row.anitube_url]));
}

/** MAL id → AniTube URL for titles we've mapped (via AniHub) that carry a mal_id. */
export async function listMappedByMalIds(malIds: number[]): Promise<Map<number, string>> {
  await ensureAniHubMapSchema();
  const rows = await selectIn<{ mal_id: number; anitube_url: string }>(
    malIds,
    (placeholders) => `SELECT mal_id, anitube_url FROM anihub_map WHERE mal_id IN (${placeholders})`,
  );
  return new Map(rows.map((row) => [row.mal_id, row.anitube_url]));
}

export async function listAniHubMapsByUrls(
  urls: string[],
): Promise<Map<string, AniHubMapRow>> {
  await ensureAniHubMapSchema();
  const rows = await selectIn<AniHubMapRow>(
    urls,
    (placeholders) => `SELECT * FROM anihub_map WHERE anitube_url IN (${placeholders})`,
  );
  return new Map(rows.map((row) => [row.anitube_url, row]));
}

export async function runAniHubMapBatch(
  limit = BATCH_LIMIT,
): Promise<{ attempted: number; mapped: number; enriched: number }> {
  const db = await mapDb();
  // Single joined read instead of 2 lookups per title on every batch.
  const titles = await db.getAllAsync<{
    anitube_url: string;
    name: string;
    year: number | null;
    anime_type: string | null;
  }>(
    `SELECT t.anitube_url, t.name, c.year, c.anime_type
     FROM titles t LEFT JOIN catalog c ON c.anitube_url = t.anitube_url
     ORDER BY t.status = 'watching' DESC, t.status = 'planned' DESC, t.has_unread DESC, t.last_checked_at DESC, t.name ASC`,
  );
  const maps = await listAniHubMapsByUrls(titles.map((t) => t.anitube_url));
  let attempted = 0;
  let mapped = 0;
  let enriched = 0;

  for (const title of titles) {
    if (attempted >= limit) break;
    const row = maps.get(title.anitube_url) ?? null;

    if (row?.anihub_id != null) {
      if (!row.meta_updated_at || !row.description) {
        attempted += 1;
        if (await enrichMappedTitle(title.anitube_url)) enriched += 1;
      }
      continue;
    }
    if (inCooldown(row)) continue;

    attempted += 1;
    const id = await resolveAniHubId({
      anitubeUrl: title.anitube_url,
      name: title.name,
      year: title.year,
      type: title.anime_type,
      malId: row?.mal_id ?? null,
    });
    if (id != null) {
      mapped += 1;
      enriched += 1;
    }
  }

  return { attempted, mapped, enriched };
}
