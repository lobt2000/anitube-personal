/**
 * MyAnimeList recommendations via Jikan v4 (unofficial MAL API, no key).
 *   GET https://api.jikan.moe/v4/anime/{mal_id}/recommendations
 *   → { data: [{ entry: { mal_id, title, url, images }, url, votes }] }
 * These are "people who liked X also liked Y" votes from MAL users, i.e. a
 * collaborative signal the genre-based scorer can't produce on its own.
 *
 * Responses are cached in SQLite for 7 days so the «Для вас» hot path is
 * usually network-free; Jikan's public instance is rate limited, so requests
 * are spaced conservatively.
 */
import { getDb } from '../db/connection';
import { createThrottledFetcher } from '../net/throttledFetch';
import { parseJikanRecommendations, type MalRecommendation } from './jikanParse';

export type { MalRecommendation } from './jikanParse';

const API = 'https://api.jikan.moe/v4';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;


const jikanFetch = createThrottledFetcher({
  minGapMs: 1_500,
  timeoutMs: 10_000,
  maxRetries: 2,
  headers: { Accept: 'application/json' },
});

async function readCache(malId: number): Promise<{ recs: MalRecommendation[]; fresh: boolean } | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ recs_json: string; fetched_at: string }>(
    'SELECT recs_json, fetched_at FROM jikan_recs_cache WHERE mal_id = ?',
    [malId],
  );
  if (!row) return null;
  try {
    const recs = JSON.parse(row.recs_json) as MalRecommendation[];
    const fresh = Date.now() - Date.parse(row.fetched_at) < CACHE_TTL_MS;
    return { recs: Array.isArray(recs) ? recs : [], fresh };
  } catch {
    return null;
  }
}

async function writeCache(malId: number, recs: MalRecommendation[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO jikan_recs_cache (mal_id, recs_json, fetched_at) VALUES (?, ?, ?)
     ON CONFLICT(mal_id) DO UPDATE SET recs_json = excluded.recs_json, fetched_at = excluded.fetched_at`,
    [malId, JSON.stringify(recs), new Date().toISOString()],
  );
}

/**
 * Cached MAL recommendations for a title. `cacheOnly` never touches the
 * network (stale cache is still returned). On network failure, falls back to
 * stale cache, else [].
 */
export async function getMalRecommendations(
  malId: number,
  options?: { cacheOnly?: boolean },
): Promise<MalRecommendation[]> {
  const cached = await readCache(malId);
  if (cached?.fresh || options?.cacheOnly) return cached?.recs ?? [];
  try {
    const res = await jikanFetch(`${API}/anime/${malId}/recommendations`);
    const recs = parseJikanRecommendations(await res.json()).slice(0, 25);
    await writeCache(malId, recs);
    return recs;
  } catch {
    return cached?.recs ?? [];
  }
}

/** Background warm-up: fetch missing/stale entries, at most `limit` network calls. */
export async function warmMalCache(malIds: number[], limit = 5): Promise<number> {
  let fetched = 0;
  for (const id of malIds) {
    if (fetched >= limit) break;
    const cached = await readCache(id);
    if (cached?.fresh) continue;
    await getMalRecommendations(id);
    fetched += 1;
  }
  return fetched;
}
