import { fetchAnimeMetadata } from '../anitube/fetch';
import { getSimilar } from '../anihub/client';
import { getAniHubMap, listAniHubMapsByUrls, listMappedByAniHubIds } from '../anihub/map';
import { catalogRowToEntry, listCatalog } from '../db/catalog';
import {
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
import type { CatalogCompletion, CatalogEntry, TitleRow } from '../db/types';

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
};

const RECS_CACHE_KEY = 'recommendations_cache_v1';

type RecommendationsCache = {
  fingerprint: string;
  builtAt: string;
  items: Recommendation[];
};

const WATCHING_WEIGHT = 2;
const COMPLETED_WEIGHT = 1;
const PLANNED_WEIGHT = 0.5;
const FAVORITE_MULTIPLIER = 1.5;
const DROPPED_PENALTY = 4;
const YEAR_PROXIMITY_YEARS = 5;
const YEAR_PROXIMITY_BOOST = 0.4;
const DEFAULT_LIMIT = 40;
const MAX_PER_PRIMARY_GENRE = 8;
const MAX_REASON_SOURCES = 3;
const MAX_REASON_SHARED_GENRES = 3;
const MAX_REASON_TRANSLATIONS = 2;
const ANIHUB_ENRICH_BUDGET_MS = 2_500;

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T | null> {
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

type HistoryAnchor = {
  title: TitleRow;
  weight: number;
  categories: string[];
  translations: string[];
  animeType: string | null;
  completion: string | null;
  year: number | null;
};

type DroppedProfile = {
  categories: string[];
};

function isWatching(status: string): boolean {
  return status === 'watching' || status === 'ongoing';
}

function isCompleted(status: string): boolean {
  return status === 'completed' || status === 'finished';
}

function isPlanned(status: string): boolean {
  return status === 'planned';
}

function isPositiveTasteStatus(status: string): boolean {
  return isWatching(status) || isCompleted(status) || isPlanned(status);
}

async function getPositiveTasteTitles(): Promise<TitleRow[]> {
  const watching = await listTitles('watching');
  const completed = await listTitles('completed');
  const planned = await listTitles('planned');
  const map = new Map<number, TitleRow>();
  for (const t of [...watching, ...completed, ...planned]) {
    if (isPositiveTasteStatus(t.status)) map.set(t.id, t);
  }
  return [...map.values()];
}

function sourceWeight(title: TitleRow): number {
  let base = COMPLETED_WEIGHT;
  if (isWatching(title.status)) base = WATCHING_WEIGHT;
  else if (isPlanned(title.status)) base = PLANNED_WEIGHT;
  else if (isCompleted(title.status)) base = COMPLETED_WEIGHT;
  if (title.is_favorite) base *= FAVORITE_MULTIPLIER;
  return base;
}

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const x of a) if (setB.has(x)) inter += 1;
  if (!inter) return 0;
  const union = new Set([...a, ...b]).size;
  return union > 0 ? inter / union : 0;
}

function sharedItems(a: string[], b: string[], cap: number): string[] {
  if (!a.length || !b.length) return [];
  const setB = new Set(b);
  const out: string[] = [];
  for (const x of a) {
    if (setB.has(x)) {
      out.push(x);
      if (out.length >= cap) break;
    }
  }
  return out;
}

function sharedCount(a: string[], b: string[], cap: number): number {
  return sharedItems(a, b, cap).length;
}

export function ratingBoost(
  rating: number | null | undefined,
  ratingCount: number | null | undefined,
): number {
  if (rating == null || ratingCount == null || ratingCount < 0) return 0;
  return Math.min(2, (rating / 10) * Math.log10(ratingCount + 1));
}

export function yearProximityBoost(
  candidateYear: number | null | undefined,
  anchorYears: number[],
): number {
  if (candidateYear == null || !anchorYears.length) return 0;
  let best = Infinity;
  for (const y of anchorYears) {
    const d = Math.abs(candidateYear - y);
    if (d < best) best = d;
  }
  return best <= YEAR_PROXIMITY_YEARS ? YEAR_PROXIMITY_BOOST : 0;
}

export function droppedPenalty(
  candidate: CatalogEntry,
  dropped: DroppedProfile[],
): number {
  let penalty = 0;
  for (const d of dropped) {
    const jac = jaccard(candidate.categories, d.categories);
    if (jac > 0) penalty += jac * DROPPED_PENALTY;
  }
  return penalty;
}

export function scoreAgainstAnchor(
  candidate: CatalogEntry,
  anchor: HistoryAnchor,
): { score: number; genreHit: boolean; sharedGenres: string[]; sharedTranslations: string[] } {
  const w = anchor.weight;
  let score = 0;

  const jac = jaccard(candidate.categories, anchor.categories);
  if (jac > 0) score += jac * 10 * w;

  const sharedGenres = sharedItems(
    candidate.categories,
    anchor.categories,
    MAX_REASON_SHARED_GENRES,
  );
  const sharedTranslations = sharedItems(
    candidate.translations,
    anchor.translations,
    MAX_REASON_TRANSLATIONS,
  );

  const tr = sharedCount(candidate.translations, anchor.translations, 3);
  if (tr > 0) score += tr * 3 * w;

  if (
    candidate.animeType &&
    anchor.animeType &&
    candidate.animeType === anchor.animeType
  ) {
    score += 1 * w;
  }

  if (
    candidate.completion &&
    anchor.completion &&
    candidate.completion === anchor.completion &&
    candidate.completion !== 'unknown'
  ) {
    score += 0.5 * w;
  }

  return { score, genreHit: jac > 0, sharedGenres, sharedTranslations };
}

function buildAnchors(
  history: TitleRow[],
  catalogByUrl: Map<string, CatalogEntry>,
): HistoryAnchor[] {
  return history.map((title) => {
    const cat = catalogByUrl.get(title.anitube_url);
    const fromTitle = parseGenres(title);
    return {
      title,
      weight: sourceWeight(title),
      categories: cat?.categories?.length ? cat.categories : fromTitle,
      translations: cat?.translations ?? [],
      animeType: cat?.animeType ?? null,
      completion: cat?.completion ?? null,
      year: cat?.year ?? null,
    };
  });
}

function buildDroppedProfiles(
  dropped: TitleRow[],
  catalogByUrl: Map<string, CatalogEntry>,
): DroppedProfile[] {
  return dropped
    .map((title) => {
      const cat = catalogByUrl.get(title.anitube_url);
      const categories = cat?.categories?.length ? cat.categories : parseGenres(title);
      return { categories };
    })
    .filter((p) => p.categories.length > 0);
}

type Scored = {
  entry: CatalogEntry;
  score: number;
  sources: { name: string; contrib: number }[];
  sharedGenres: string[];
  sharedTranslations: string[];
};

function scoreCandidate(
  candidate: CatalogEntry,
  anchors: HistoryAnchor[],
  dropped: DroppedProfile[],
  anchorYears: number[],
): Scored | null {
  let score = 0;
  const sources: { name: string; contrib: number }[] = [];
  const genreBag = new Map<string, number>();
  const translationBag = new Map<string, number>();

  for (const anchor of anchors) {
    const { score: part, sharedGenres, sharedTranslations } = scoreAgainstAnchor(
      candidate,
      anchor,
    );
    if (part <= 0) continue;
    score += part;
    sources.push({ name: anchor.title.name, contrib: part });
    for (const g of sharedGenres) genreBag.set(g, (genreBag.get(g) ?? 0) + 1);
    for (const t of sharedTranslations) {
      translationBag.set(t, (translationBag.get(t) ?? 0) + 1);
    }
  }

  if (score <= 0) return null;

  score += ratingBoost(candidate.rating, candidate.ratingCount);
  score += yearProximityBoost(candidate.year, anchorYears);
  score -= droppedPenalty(candidate, dropped);
  if (score <= 0) return null;

  sources.sort((a, b) => b.contrib - a.contrib);

  const sharedGenres = [...genreBag.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'uk'))
    .slice(0, MAX_REASON_SHARED_GENRES)
    .map(([g]) => g);
  const sharedTranslations = [...translationBag.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'uk'))
    .slice(0, MAX_REASON_TRANSLATIONS)
    .map(([t]) => t);

  return {
    entry: candidate,
    score,
    sources: sources.slice(0, MAX_REASON_SOURCES),
    sharedGenres,
    sharedTranslations,
  };
}

function formatReason(scored: Scored, similarNote?: string): string {
  const parts: string[] = [];
  const names = scored.sources.map((s) => `«${s.name}»`).join(', ');
  parts.push(names ? `Схоже на ${names}` : 'Схожий профіль');
  if (scored.sharedGenres.length) {
    parts.push(`спільні: ${scored.sharedGenres.join(', ')}`);
  } else if (scored.entry.categories.length) {
    parts.push(`жанри: ${scored.entry.categories.slice(0, 3).join(', ')}`);
  }
  if (scored.sharedTranslations.length) {
    parts.push(`переклад: ${scored.sharedTranslations.join(', ')}`);
  }
  if (scored.entry.rating != null) {
    parts.push(`рейтинг ${scored.entry.rating.toFixed(1)}`);
  }
  if (similarNote) parts.push(similarNote);
  return parts.join(' · ');
}

function applyDiversity(scored: Scored[], limit: number): Scored[] {
  const picked: Scored[] = [];
  const perGenre = new Map<string, number>();
  const used = new Set<string>();

  const primary = (e: CatalogEntry) => e.categories[0] ?? '(інше)';

  const tryPick = (respectCap: boolean) => {
    for (const item of scored) {
      if (picked.length >= limit) break;
      if (used.has(item.entry.url)) continue;
      const g = primary(item.entry);
      const count = perGenre.get(g) ?? 0;
      if (respectCap && count >= MAX_PER_PRIMARY_GENRE) continue;
      picked.push(item);
      used.add(item.entry.url);
      perGenre.set(g, count + 1);
    }
  };

  tryPick(true);
  if (picked.length < limit) tryPick(false);
  return picked;
}

function toRecommendation(
  s: Scored,
  similarNote?: string,
  extra?: {
    posterUrl?: string | null;
    hasUkrainianDub?: boolean;
    description?: string | null;
    bannerUrl?: string | null;
    categories?: string[];
  },
): Recommendation {
  const categories =
    extra?.categories?.length ? extra.categories : s.entry.categories;
  return {
    url: s.entry.url,
    name: s.entry.name,
    posterUrl: extra?.posterUrl || s.entry.posterUrl,
    score: s.score,
    reason: formatReason(
      { ...s, entry: { ...s.entry, categories } },
      similarNote,
    ),
    categories,
    animeType: s.entry.animeType,
    completion: s.entry.completion,
    year: s.entry.year,
    rating: s.entry.rating,
    hasUkrainianDub: extra?.hasUkrainianDub,
    description: extra?.description ?? s.entry.description,
    bannerUrl: extra?.bannerUrl ?? null,
  };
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

export async function buildRecommendations(
  limit = DEFAULT_LIMIT,
): Promise<Recommendation[]> {
  const history = await getPositiveTasteTitles();
  if (!history.length) return [];

  const historyIds = new Set(history.map((t) => t.id));
  const tracked = await getTrackedUrls();
  const hidden = await listHiddenRecommendationUrls();
  const similar = await listSimilarCached();
  const droppedTitles = await listTitles('dropped');

  const catalogRows = await listCatalog({ limit: 100_000 });
  const catalogEntries = catalogRows.map(catalogRowToEntry);
  const catalogByUrl = new Map(catalogEntries.map((e) => [e.url, e]));
  const anchors = buildAnchors(history, catalogByUrl);
  const dropped = buildDroppedProfiles(droppedTitles, catalogByUrl);
  const anchorYears = anchors
    .map((a) => a.year)
    .filter((y): y is number => y != null);

  const scoredMap = new Map<string, Scored>();

  for (const entry of catalogEntries) {
    if (tracked.has(entry.url) || hidden.has(entry.url)) continue;
    const scored = scoreCandidate(entry, anchors, dropped, anchorYears);
    if (!scored) continue;
    scoredMap.set(entry.url, scored);
  }

  // Optional «Схоже Аніме» boost
  const similarNotes = new Map<string, string>();
  for (const item of similar) {
    if (!historyIds.has(item.from_title_id)) continue;
    if (tracked.has(item.related_url) || hidden.has(item.related_url)) continue;

    const source = history.find((t) => t.id === item.from_title_id);
    const boost = source && isWatching(source.status) ? 4 : 3;
    const existing = scoredMap.get(item.related_url);
    if (existing) {
      existing.score += boost;
      if (source) {
        existing.sources = [
          { name: source.name, contrib: boost },
          ...existing.sources,
        ]
          .sort((a, b) => b.contrib - a.contrib)
          .slice(0, MAX_REASON_SOURCES);
      }
    } else {
      const fromCatalog = catalogByUrl.get(item.related_url);
      scoredMap.set(item.related_url, {
        entry: fromCatalog ?? {
          newsId: null,
          url: item.related_url,
          name: item.related_name,
          posterUrl: item.related_poster,
          year: null,
          episodesCurrent: 0,
          episodesTotal: null,
          completion: 'unknown',
          categories: [],
          translations: [],
          voiceActors: [],
          rating: null,
          ratingCount: null,
          description: null,
          ageRating: null,
          animeType: null,
          dubSubLabel: null,
          lastListNote: null,
          scrapedAt: new Date().toISOString(),
        },
        score: boost,
        sources: source ? [{ name: source.name, contrib: boost }] : [],
        sharedGenres: [],
        sharedTranslations: [],
      });
    }
    if (source) {
      similarNotes.set(
        item.related_url,
        `AniTube схоже з «${source.name}»`,
      );
    }
  }

  // Optional AniHub similar boost (mapped titles only)
  try {
    const deadline = Date.now() + ANIHUB_ENRICH_BUDGET_MS;
    const remainingBudget = () => deadline - Date.now();
    const anchorsForAniHub = history
      .filter((title) => isWatching(title.status) || isCompleted(title.status))
      .slice(0, 5);
    anihubAnchors:
    for (const source of anchorsForAniHub) {
      if (remainingBudget() <= 0) break;

      const mappedAnchor = await withTimeout(
        getAniHubMap(source.anitube_url),
        remainingBudget(),
      );
      if (mappedAnchor == null && remainingBudget() <= 0) break;
      const anihubId = mappedAnchor?.anihub_id;
      if (anihubId == null) continue;

      let similars: Awaited<ReturnType<typeof getSimilar>> | null = [];
      try {
        similars = await withTimeout(getSimilar(anihubId), remainingBudget());
      } catch {
        continue;
      }
      if (similars == null) break;

      const mapped = await withTimeout(
        listMappedByAniHubIds(similars.map((item) => item.id)),
        remainingBudget(),
      );
      if (mapped == null) break;
      for (const sim of similars) {
        if (remainingBudget() <= 0) break anihubAnchors;

        const relatedUrl = mapped.get(sim.id);
        if (!relatedUrl) continue;
        if (tracked.has(relatedUrl) || hidden.has(relatedUrl)) continue;

        const boost = isWatching(source.status) ? 4 : 3;
        const existing = scoredMap.get(relatedUrl);
        if (existing) {
          existing.score += boost;
          existing.sources = [
            { name: source.name, contrib: boost },
            ...existing.sources,
          ]
            .sort((a, b) => b.contrib - a.contrib)
            .slice(0, MAX_REASON_SOURCES);
        } else {
          const fromCatalog = catalogByUrl.get(relatedUrl);
          scoredMap.set(relatedUrl, {
            entry: fromCatalog ?? {
              newsId: null,
              url: relatedUrl,
              name:
                sim.title_ukrainian ??
                sim.title_original ??
                sim.title_english ??
                relatedUrl,
              posterUrl: sim.poster_url ?? null,
              year: sim.year,
              episodesCurrent: 0,
              episodesTotal: sim.episodes_count,
              completion: 'unknown',
              categories: [],
              translations: [],
              voiceActors: [],
              rating: null,
              ratingCount: null,
              description: null,
              ageRating: null,
              animeType: sim.type,
              dubSubLabel: null,
              lastListNote: null,
              scrapedAt: new Date().toISOString(),
            },
            score: boost,
            sources: [{ name: source.name, contrib: boost }],
            sharedGenres: [],
            sharedTranslations: [],
          });
        }
        similarNotes.set(
          relatedUrl,
          `AniHub схоже з «${source.name}»`,
        );
      }
    }
  } catch {
    // AniHub enrichment is optional; keep AniTube recommendations intact.
  }

  const ranked = [...scoredMap.values()].sort(
    (a, b) =>
      b.score - a.score || a.entry.name.localeCompare(b.entry.name, 'uk'),
  );

  const picked = applyDiversity(ranked, limit);
  let maps: Awaited<ReturnType<typeof listAniHubMapsByUrls>> = new Map();
  try {
    maps = await listAniHubMapsByUrls(picked.map((s) => s.entry.url));
  } catch {
    // Map enrich is optional — never block catalog recommendations.
  }
  return picked.map((s) => {
    const map = maps.get(s.entry.url);
    let genres: string[] = [];
    if (map?.genres_json) {
      try {
        const parsed = JSON.parse(map.genres_json) as unknown;
        if (Array.isArray(parsed)) genres = parsed.map(String);
      } catch {
        genres = [];
      }
    }
    return toRecommendation(s, similarNotes.get(s.entry.url), {
      posterUrl: s.entry.posterUrl || map?.poster_url || null,
      hasUkrainianDub: map?.has_ukrainian_dub === 1,
      description: s.entry.description || map?.description || null,
      bannerUrl: map?.banner_url ?? null,
      categories: s.entry.categories.length ? s.entry.categories : genres,
    });
  });
}

/** Exported for diagnostics */
export async function countHistorySources(): Promise<{
  watching: number;
  completed: number;
  planned: number;
  favorites: number;
  similar: number;
  catalog: number;
  hidden: number;
}> {
  const watching = await listTitles('watching');
  const completed = await listTitles('completed');
  const planned = await listTitles('planned');
  const favorites = await listTitles('favorites');
  const hidden = await listHiddenRecommendationUrls();
  const db = await getDb();
  const historyIds = [...watching, ...completed, ...planned].map((t) => t.id);
  let similar = 0;
  if (historyIds.length) {
    const placeholders = historyIds.map(() => '?').join(',');
    const row = await db.getFirstAsync<{ c: number }>(
      `SELECT COUNT(*) as c FROM similar_cache WHERE from_title_id IN (${placeholders})`,
      historyIds,
    );
    similar = row?.c ?? 0;
  }
  const cat = await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) as c FROM catalog');
  return {
    watching: watching.length,
    completed: completed.length,
    planned: planned.length,
    favorites: favorites.length,
    similar,
    catalog: cat?.c ?? 0,
    hidden: hidden.size,
  };
}

export function recommendationsFingerprint(
  stats: Awaited<ReturnType<typeof countHistorySources>>,
): string {
  return [
    stats.watching,
    stats.completed,
    stats.planned,
    stats.favorites,
    stats.catalog,
    stats.hidden,
    stats.similar,
  ].join('|');
}

export async function loadCachedRecommendations(): Promise<{
  items: Recommendation[];
  fingerprint: string;
  builtAt: string;
} | null> {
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

export async function saveRecommendationsCache(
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

export async function updateCachedRecommendations(
  items: Recommendation[],
): Promise<void> {
  const stats = await countHistorySources();
  await saveRecommendationsCache(items, recommendationsFingerprint(stats));
}
