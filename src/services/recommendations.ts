import { fetchAnimeMetadata } from '../anitube/fetch';
import { getSimilar } from '../anihub/client';
import {
  getAniHubMap,
  listAniHubMapsByUrls,
  listMappedByAniHubIds,
  listMappedByMalIds,
} from '../anihub/map';
import { listAllCatalogEntries } from '../db/catalog';
import {
  countTitlesByStatus,
  getDb,
  getSetting,
  getTrackedUrls,
  listHiddenRecommendationUrls,
  listSimilarCached,
  listTitles,
  parseGenres,
  setSetting,
  upsertTitleFromParsed,
} from '../db/database';
import type { AniHubMapRow, CatalogCompletion, CatalogEntry, TitleRow } from '../db/types';
import { compareUk } from '../lib/collate';
import { parseJsonArray } from '../lib/json';
import { getMalRecommendations, warmMalCache } from '../mal/jikan';
import {
  addSimilarBoost,
  buildGenreWeights,
  buildTokenWeights,
  formatReason,
  learnMultipliers,
  meanWeight,
  mmrRerank,
  PART_KEYS,
  recencyMultiplier,
  scoreCandidate,
  stubEntry,
  WEIGHTS,
  type Anchor,
  type FeedbackSample,
  type Multipliers,
  type ScoreParts,
  type Scored,
  type ScoringContext,
} from './recommendationScoring';

export type Recommendation = {
  url: string;
  name: string;
  posterUrl: string | null;
  score: number;
  reason: string;
  categories: string[];
  animeType: string | null;
  completion: CatalogCompletion;
  year: number | null;
  rating: number | null;
  hasUkrainianDub?: boolean;
  description?: string | null;
  bannerUrl?: string | null;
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

const DEFAULT_LIMIT = 40;
const ANIHUB_ENRICH_BUDGET_MS = 2_500;
const ANIHUB_MAX_ANCHORS = 5;
const SIMILAR_BOOST_WATCHING = 4;
const SIMILAR_BOOST_OTHER = 3;
const MAL_BUDGET_MS = 2_000;
const MAL_MAX_ANCHORS = 8;
const MMR_LAMBDA = 0.75;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  if (timeoutMs <= 0) return null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

const isWatching = (s: string) => s === 'watching';
const isCompleted = (s: string) => s === 'completed';
const isPlanned = (s: string) => s === 'planned';

function sourceWeight(title: TitleRow): number {
  let base: number = WEIGHTS.completed;
  if (isWatching(title.status)) base = WEIGHTS.watching;
  else if (isPlanned(title.status)) base = WEIGHTS.planned;
  if (title.is_favorite) base *= WEIGHTS.favoriteMultiplier;
  return base;
}

function similarBoost(source: TitleRow): number {
  return isWatching(source.status) ? SIMILAR_BOOST_WATCHING : SIMILAR_BOOST_OTHER;
}

/** Catalog categories when known, else the genres stored on the tracked title. */
function categoriesFor(title: TitleRow, catalogByUrl: Map<string, CatalogEntry>): string[] {
  const cat = catalogByUrl.get(title.anitube_url);
  return cat?.categories?.length ? cat.categories : parseGenres(title);
}

function buildAnchors(
  history: TitleRow[],
  catalogByUrl: Map<string, CatalogEntry>,
  now = Date.now(),
): Anchor[] {
  return history.map((title) => {
    const cat = catalogByUrl.get(title.anitube_url);
    return {
      name: title.name,
      // Titles opened recently in the app say more about current taste.
      weight: sourceWeight(title) * recencyMultiplier(title.last_opened_at, now),
      categories: new Set(categoriesFor(title, catalogByUrl)),
      translations: new Set(cat?.translations ?? []),
      animeType: cat?.animeType ?? null,
      completion: cat?.completion ?? null,
      year: cat?.year ?? null,
    };
  });
}

/**
 * Pull "СХОЖЕ АНІМЕ" from watching + completed titles (optional boost).
 * May yield nothing when Cloudflare blocks plain fetch.
 */
export async function enrichFromWatchHistory(options?: {
  maxWatching?: number;
  maxCompleted?: number;
  onProgress?: (done: number, total: number, name: string) => void;
}): Promise<number> {
  const maxWatching = options?.maxWatching ?? 40;
  const maxCompleted = options?.maxCompleted ?? 60;
  const watching = (await listTitles('watching')).slice(0, maxWatching);
  const completed = (await listTitles('completed')).slice(0, maxCompleted);
  const targets = [...watching, ...completed];
  let ok = 0;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    options?.onProgress?.(i + 1, targets.length, t.name);
    try {
      const parsed = await fetchAnimeMetadata(t.anitube_url);
      await upsertTitleFromParsed(parsed);
      ok += 1;
    } catch {
      // ignore single failures
    }
  }
  return ok;
}

/** Optional AniHub «similar» boost for mapped anchors, bounded by a time budget. */
async function applyAniHubSimilar(
  history: TitleRow[],
  scored: Map<string, Scored>,
  excluded: (url: string) => boolean,
  catalogByUrl: Map<string, CatalogEntry>,
  similarNotes: Map<string, string>,
  multipliers: Multipliers,
): Promise<void> {
  const deadline = Date.now() + ANIHUB_ENRICH_BUDGET_MS;
  const remaining = () => deadline - Date.now();
  const anchors = history
    .filter((t) => isWatching(t.status) || isCompleted(t.status))
    .slice(0, ANIHUB_MAX_ANCHORS);

  for (const source of anchors) {
    if (remaining() <= 0) return;
    const map = await withTimeout(getAniHubMap(source.anitube_url), remaining());
    if (map?.anihub_id == null) {
      if (remaining() <= 0) return;
      continue;
    }

    let similars: Awaited<ReturnType<typeof getSimilar>> | null;
    try {
      similars = await withTimeout(getSimilar(map.anihub_id), remaining());
    } catch {
      continue;
    }
    if (similars == null) return;

    const mapped = await withTimeout(
      listMappedByAniHubIds(similars.map((s) => s.id)),
      remaining(),
    );
    if (mapped == null) return;

    for (const sim of similars) {
      const url = mapped.get(sim.id);
      if (!url || excluded(url)) continue;
      addSimilarBoost(
        scored,
        url,
        similarBoost(source),
        source.name,
        () =>
          catalogByUrl.get(url) ??
          stubEntry({
            url,
            name: sim.title_ukrainian ?? sim.title_original ?? sim.title_english ?? url,
            posterUrl: sim.poster_url ?? null,
            year: sim.year,
            episodesTotal: sim.episodes_count,
            animeType: sim.type,
          }),
        { multipliers },
      );
      similarNotes.set(url, `AniHub схоже з «${source.name}»`);
    }
  }
}

/** MAL boost: more user votes → stronger signal (log-scaled, capped). */
export function malBoost(votes: number, watching: boolean): number {
  const base = 1.5 + Math.min(2.5, 0.6 * Math.log2(1 + Math.max(0, votes)));
  return watching ? base * 1.2 : base;
}

/** Strongest anchors (by weight) that have a MAL id via the AniHub map. */
function malAnchors(
  history: TitleRow[],
  anchors: Anchor[],
  maps: Map<string, AniHubMapRow>,
): { title: TitleRow; malId: number }[] {
  return history
    .map((title, i) => ({ title, weight: anchors[i].weight, malId: maps.get(title.anitube_url)?.mal_id }))
    .filter((a): a is { title: TitleRow; weight: number; malId: number } => a.malId != null)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAL_MAX_ANCHORS)
    .map(({ title, malId }) => ({ title, malId }));
}

/**
 * MyAnimeList "also liked" boost. Uses the 7-day cache first; uncached anchors
 * hit Jikan within a time budget. Only titles we've mapped to MAL can be matched.
 */
async function applyMalSimilar(
  sources: { title: TitleRow; malId: number }[],
  scored: Map<string, Scored>,
  excluded: (url: string) => boolean,
  catalogByUrl: Map<string, CatalogEntry>,
  similarNotes: Map<string, string>,
  multipliers: Multipliers,
): Promise<void> {
  if (!sources.length) return;
  const deadline = Date.now() + MAL_BUDGET_MS;
  const perSource: { title: TitleRow; recs: Awaited<ReturnType<typeof getMalRecommendations>> }[] = [];
  for (const { title, malId } of sources) {
    const remaining = deadline - Date.now();
    const recs =
      remaining > 0
        ? ((await withTimeout(getMalRecommendations(malId), remaining)) ??
          (await getMalRecommendations(malId, { cacheOnly: true })))
        : await getMalRecommendations(malId, { cacheOnly: true });
    if (recs.length) perSource.push({ title, recs });
  }
  const urlByMal = await listMappedByMalIds(perSource.flatMap((p) => p.recs.map((r) => r.malId)));

  for (const { title, recs } of perSource) {
    for (const rec of recs) {
      const url = urlByMal.get(rec.malId);
      if (!url || excluded(url)) continue;
      addSimilarBoost(
        scored,
        url,
        malBoost(rec.votes, isWatching(title.status)),
        title.name,
        () => catalogByUrl.get(url) ?? stubEntry({ url, name: rec.title || url }),
        { part: 'mal', multipliers },
      );
      if (!similarNotes.has(url)) {
        similarNotes.set(url, `MAL: глядачам «${title.name}» сподобалось`);
      }
    }
  }
}

const FEEDBACK_SAMPLE_LIMIT = 500;

async function loadFeedback(): Promise<FeedbackSample[]> {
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

/** Pre-fetch MAL recommendations for top anchors in the background. */
export async function warmMalRecommendations(limit = 5): Promise<number> {
  const history = [
    ...(await listTitles('watching')),
    ...(await listTitles('completed')),
  ];
  const maps = await listAniHubMapsByUrls(history.map((t) => t.anitube_url));
  const ids = history
    .map((t) => maps.get(t.anitube_url)?.mal_id)
    .filter((id): id is number => id != null);
  return warmMalCache(ids, limit);
}

export async function buildRecommendations(limit = DEFAULT_LIMIT): Promise<Recommendation[]> {
  const [watching, completed, planned, droppedTitles] = await Promise.all([
    listTitles('watching'),
    listTitles('completed'),
    listTitles('planned'),
    listTitles('dropped'),
  ]);
  const history = [...watching, ...completed, ...planned];
  if (!history.length) return [];

  const [tracked, hidden, similar, catalogEntries, feedback, historyMaps] = await Promise.all([
    getTrackedUrls(),
    listHiddenRecommendationUrls(),
    listSimilarCached(),
    listAllCatalogEntries(),
    loadFeedback(),
    listAniHubMapsByUrls(history.map((t) => t.anitube_url)).catch(
      () => new Map<string, AniHubMapRow>(),
    ),
  ]);
  const multipliers = learnMultipliers(feedback);
  const excluded = (url: string) => tracked.has(url) || hidden.has(url);

  const catalogByUrl = new Map(catalogEntries.map((e) => [e.url, e]));
  const historyById = new Map(history.map((t) => [t.id, t]));
  const anchors = buildAnchors(history, catalogByUrl);

  const translationWeights = buildTokenWeights(catalogEntries.map((e) => e.translations));
  const ctx: ScoringContext = {
    anchors,
    // Only the nearest year counts, so duplicates are dropped once here.
    anchorYears: [...new Set(anchors.map((a) => a.year).filter((y): y is number => y != null))],
    weights: buildGenreWeights(catalogEntries),
    translationWeights,
    translationMean: meanWeight(translationWeights),
    multipliers,
    dropped: droppedTitles
      .map((t) => new Set(categoriesFor(t, catalogByUrl)))
      .filter((s) => s.size > 0),
    // Hidden recommendations: a soft "not interested" signal.
    hidden: [...hidden]
      .map((url) => new Set(catalogByUrl.get(url)?.categories ?? []))
      .filter((s) => s.size > 0),
  };

  const scored = new Map<string, Scored>();
  for (const entry of catalogEntries) {
    if (excluded(entry.url)) continue;
    const s = scoreCandidate(entry, ctx);
    if (s) scored.set(entry.url, s);
  }

  // Optional AniTube «Схоже аніме» boost
  const similarNotes = new Map<string, string>();
  for (const item of similar) {
    const source = historyById.get(item.from_title_id);
    if (!source || excluded(item.related_url)) continue;
    addSimilarBoost(
      scored,
      item.related_url,
      similarBoost(source),
      source.name,
      () =>
        catalogByUrl.get(item.related_url) ??
        stubEntry({
          url: item.related_url,
          name: item.related_name,
          posterUrl: item.related_poster,
        }),
      { multipliers },
    );
    similarNotes.set(item.related_url, `AniTube схоже з «${source.name}»`);
  }

  try {
    await applyAniHubSimilar(history, scored, excluded, catalogByUrl, similarNotes, multipliers);
  } catch {
    // AniHub enrichment is optional; keep AniTube recommendations intact.
  }

  try {
    await applyMalSimilar(
      malAnchors(history, anchors, historyMaps),
      scored,
      excluded,
      catalogByUrl,
      similarNotes,
      multipliers,
    );
  } catch {
    // MAL signal is optional.
  }

  const ranked = [...scored.values()]
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || compareUk(a.entry.name, b.entry.name));
  const picked = mmrRerank(ranked, limit, ctx.weights, MMR_LAMBDA);

  let maps: Awaited<ReturnType<typeof listAniHubMapsByUrls>> = new Map();
  try {
    maps = await listAniHubMapsByUrls(picked.map((s) => s.entry.url));
  } catch {
    // Map enrich is optional — never block catalog recommendations.
  }

  return picked.map((s) => {
    const map = maps.get(s.entry.url);
    const categories = s.entry.categories.length
      ? s.entry.categories
      : parseJsonArray(map?.genres_json);
    return {
      url: s.entry.url,
      name: s.entry.name,
      posterUrl: s.entry.posterUrl || map?.poster_url || null,
      score: s.score,
      reason: formatReason(s, categories, similarNotes.get(s.entry.url)),
      categories,
      animeType: s.entry.animeType,
      completion: s.entry.completion,
      year: s.entry.year,
      rating: s.entry.rating,
      hasUkrainianDub: map?.has_ukrainian_dub === 1,
      description: s.entry.description || map?.description || null,
      parts: roundParts(s.parts),
      bannerUrl: map?.banner_url ?? null,
    };
  });
}

function roundParts(parts: ScoreParts): ScoreParts {
  const out = { ...parts };
  for (const k of PART_KEYS) out[k] = Math.round(parts[k] * 1000) / 1000;
  return out;
}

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
