import { getDb } from '../db/connection';
import { getSetting, setSetting } from '../db/settings';
import { countTitlesByStatus } from '../db/titles';
import type { CatalogCompletion } from '../db/types';
import type { FeedbackSample, ScoreParts } from './recommendationScoring';

/** What «Для вас» keeps between visits: the last build and the user's feedback on it. */

export type Recommendation = {
  url: string;
  name: string;
  posterUrl: string | null;
  reason: string;
  categories: string[];
  animeType: string | null;
  completion: CatalogCompletion;
  hasUkrainianDub?: boolean;
  /** Score breakdown at build time; stored with add/hide feedback to tune weights. */
  parts?: ScoreParts;
};

// v3: MMR, dub-team IDF, recency, MAL signal and learned multipliers.
const RECS_CACHE_KEY = 'recommendations_cache_v3';

type RecommendationsCache = {
  fingerprint: string;
  builtAt: string;
  items: Recommendation[];
};

export type HistorySourceStats = {
  watching: number;
  completed: number;
  planned: number;
  favorites: number;
  similar: number;
  catalog: number;
  hidden: number;
  /** Opaque: changes when any title status/favorite or the catalog sync time changes. */
  signature: string;
};

/** Counts for the banner + cache fingerprint, in a handful of aggregate queries. */
export async function countHistorySources(): Promise<HistorySourceStats> {
  const db = await getDb();
  const [titles, other] = await Promise.all([
    countTitlesByStatus(),
    db.getFirstAsync<{
      similar: number;
      catalog: number;
      hidden: number;
      catalog_sync: string | null;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM similar_cache s JOIN titles t ON t.id = s.from_title_id
            WHERE t.status IN ('watching','completed','planned')) AS similar,
         (SELECT COUNT(*) FROM catalog) AS catalog,
         (SELECT COUNT(*) FROM recommendation_hidden) AS hidden,
         (SELECT COALESCE(last_incremental_at, '') || '/' || COALESCE(last_full_import_at, '')
            FROM catalog_meta WHERE id = 1) AS catalog_sync`,
    ),
  ]);
  return {
    watching: titles.watching,
    completed: titles.completed,
    planned: titles.planned,
    favorites: titles.favorites,
    similar: other?.similar ?? 0,
    catalog: other?.catalog ?? 0,
    hidden: other?.hidden ?? 0,
    signature: `${titles.signature}:${other?.catalog_sync ?? ''}`,
  };
}

export function recommendationsFingerprint(stats: HistorySourceStats): string {
  return [
    stats.watching,
    stats.completed,
    stats.planned,
    stats.favorites,
    stats.catalog,
    stats.hidden,
    stats.similar,
    stats.signature,
  ].join('|');
}

export async function loadCachedRecommendations(): Promise<RecommendationsCache | null> {
  const raw = await getSetting(RECS_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as RecommendationsCache;
    if (!parsed?.fingerprint || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveRecommendationsCache(
  items: Recommendation[],
  fingerprint: string,
): Promise<void> {
  const payload: RecommendationsCache = {
    fingerprint,
    builtAt: new Date().toISOString(),
    items,
  };
  await setSetting(RECS_CACHE_KEY, JSON.stringify(payload));
}

export async function invalidateRecommendationsCache(): Promise<void> {
  await setSetting(RECS_CACHE_KEY, '');
}

/** Cache `items` against the current lists; returns the counts it fingerprinted. */
export async function updateCachedRecommendations(
  items: Recommendation[],
): Promise<HistorySourceStats> {
  const stats = await countHistorySources();
  await saveRecommendationsCache(items, recommendationsFingerprint(stats));
  return stats;
}

const FEEDBACK_SAMPLE_LIMIT = 500;

/** The latest feedback, to learn from. */
export async function loadFeedback(): Promise<FeedbackSample[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ label: number; parts_json: string }>(
    'SELECT label, parts_json FROM rec_feedback ORDER BY id DESC LIMIT ?',
    [FEEDBACK_SAMPLE_LIMIT],
  );
  const out: FeedbackSample[] = [];
  for (const r of rows) {
    try {
      out.push({ label: r.label ? 1 : 0, parts: JSON.parse(r.parts_json) as Partial<ScoreParts> });
    } catch {
      // skip corrupt row
    }
  }
  return out;
}

/** Record explicit feedback: 1 = added to a list from «Для вас», 0 = hidden. */
export async function recordRecFeedback(rec: Recommendation, label: 0 | 1): Promise<void> {
  if (!rec.parts) return;
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO rec_feedback (anitube_url, label, parts_json, at) VALUES (?, ?, ?, ?)',
    [rec.url, label, JSON.stringify(rec.parts), new Date().toISOString()],
  );
}
