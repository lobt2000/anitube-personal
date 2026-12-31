import { fetchAnimeMetadata } from '../anitube/fetch';
import { getSimilar } from '../anihub/client';
import { listAniHubMapsByUrls, listMappedByAniHubIds, listMappedByMalIds } from '../anihub/map';
import { listCatalogSummaries } from '../db/catalog';
import { listHiddenRecommendationUrls } from '../db/hiddenRecommendations';
import {
  getTrackedUrls,
  listSimilarCached,
  listTitles,
  parseGenres,
  upsertTitleFromParsed,
} from '../db/titles';
import type { AniHubMapRow, CatalogSummary, TitleRow } from '../db/types';
import { compareUk } from '../lib/collate';
import { parseJsonArray } from '../lib/json';
import { getMalRecommendations, warmMalCache } from '../mal/jikan';
import {
  addSimilarBoost,
  buildGenreWeights,
  buildTokenWeights,
  createScoringContext,
  formatReason,
  learnMultipliers,
  mmrRerank,
  PART_KEYS,
  recencyMultiplier,
  scoreCandidate,
  sharedWithLists,
  stubEntry,
  WEIGHTS,
  type Anchor,
  type Multipliers,
  type ScoreParts,
  type Scored,
} from './recommendationScoring';
import { loadFeedback, type Recommendation } from './recommendationStore';

type Catalog = Map<string, CatalogSummary>;
type AniHubMaps = Map<string, AniHubMapRow>;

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
function categoriesFor(title: TitleRow, catalogByUrl: Catalog): string[] {
  const cat = catalogByUrl.get(title.anitube_url);
  return cat?.categories?.length ? cat.categories : parseGenres(title);
}

function buildAnchors(
  history: TitleRow[],
  catalogByUrl: Catalog,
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
 * Read the pages of watching + completed titles whose genres are not known: without
 * them a title says nothing about taste. The others are left alone, to spare AniTube.
 */
export async function enrichFromWatchHistory(options?: {
  maxWatching?: number;
  maxCompleted?: number;
  onProgress?: (done: number, total: number, name: string) => void;
}): Promise<number> {
  const maxWatching = options?.maxWatching ?? 40;
  const maxCompleted = options?.maxCompleted ?? 60;
  const catalogByUrl: Catalog = new Map((await listCatalogSummaries()).map((e) => [e.url, e]));
  const unknown = (t: TitleRow) => !categoriesFor(t, catalogByUrl).length;
  const watching = (await listTitles('watching')).filter(unknown).slice(0, maxWatching);
  const completed = (await listTitles('completed')).filter(unknown).slice(0, maxCompleted);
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

type OutsideSignal = {
  url: string;
  boost: number;
  /** The title of the user's it is similar to. */
  source: TitleRow;
  /** Says so in the card's text. */
  note: string;
  part?: 'similar' | 'mal';
  /** For a title that is not in the catalog. */
  stub: () => Parameters<typeof stubEntry>[0];
};

/** Scores and «similar to» notes as they grow: the catalog first, then the outside signals. */
function createCandidates(
  catalogByUrl: Catalog,
  excluded: (url: string) => boolean,
  multipliers: Multipliers,
) {
  const scored = new Map<string, Scored>();
  const notes = new Map<string, string>();
  const add = ({ url, boost, source, note, part = 'similar', stub }: OutsideSignal) => {
    if (excluded(url)) return;
    const entry = () => catalogByUrl.get(url) ?? stubEntry(stub());
    addSimilarBoost(scored, url, boost, source.name, entry, { part, multipliers });
    // MAL's note only where the sites themselves say nothing.
    if (part !== 'mal' || !notes.has(url)) notes.set(url, note);
  };
  return { scored, notes, add };
}

type AddSignal = ReturnType<typeof createCandidates>['add'];

/** Optional AniHub «similar» boost for mapped anchors, bounded by a time budget. */
async function applyAniHubSimilar(
  history: TitleRow[],
  maps: AniHubMaps,
  add: AddSignal,
): Promise<void> {
  const deadline = Date.now() + ANIHUB_ENRICH_BUDGET_MS;
  const remaining = () => deadline - Date.now();
  const anchors = history
    .filter((t) => isWatching(t.status) || isCompleted(t.status))
    .slice(0, ANIHUB_MAX_ANCHORS);

  for (const source of anchors) {
    if (remaining() <= 0) return;
    const anihubId = maps.get(source.anitube_url)?.anihub_id;
    if (anihubId == null) continue;

    let similars: Awaited<ReturnType<typeof getSimilar>> | null;
    try {
      similars = await withTimeout(getSimilar(anihubId), remaining());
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
      if (!url) continue;
      add({
        url,
        boost: similarBoost(source),
        source,
        note: `AniHub схоже з «${source.name}»`,
        stub: () => ({
          url,
          name: sim.title_ukrainian ?? sim.title_original ?? sim.title_english ?? url,
          posterUrl: sim.poster_url ?? null,
          year: sim.year,
          animeType: sim.type,
        }),
      });
    }
  }
}

/** MAL boost: more user votes → stronger signal (log-scaled, capped). */
function malBoost(votes: number, watching: boolean): number {
  const base = 1.5 + Math.min(2.5, 0.6 * Math.log2(1 + Math.max(0, votes)));
  return watching ? base * 1.2 : base;
}

/** Strongest anchors (by weight) that have a MAL id via the AniHub map. */
function malAnchors(
  history: TitleRow[],
  anchors: Anchor[],
  maps: AniHubMaps,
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
  add: AddSignal,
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
      if (!url) continue;
      add({
        url,
        boost: malBoost(rec.votes, isWatching(title.status)),
        source: title,
        note: `MAL: глядачам «${title.name}» сподобалось`,
        part: 'mal',
        stub: () => ({ url, name: rec.title || url }),
      });
    }
  }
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
    listCatalogSummaries(),
    loadFeedback(),
    listAniHubMapsByUrls(history.map((t) => t.anitube_url)).catch((): AniHubMaps => new Map()),
  ]);
  const multipliers = learnMultipliers(feedback);
  const excluded = (url: string) => tracked.has(url) || hidden.has(url);

  const catalogByUrl = new Map(catalogEntries.map((e) => [e.url, e]));
  const historyById = new Map(history.map((t) => [t.id, t]));
  const anchors = buildAnchors(history, catalogByUrl);

  const ctx = createScoringContext({
    anchors,
    weights: buildGenreWeights(catalogEntries),
    translationWeights: buildTokenWeights(catalogEntries.map((e) => e.translations)),
    multipliers,
    dropped: droppedTitles.map((t) => new Set(categoriesFor(t, catalogByUrl))),
    // Hidden recommendations: a soft "not interested" signal.
    hidden: [...hidden].map((url) => new Set(catalogByUrl.get(url)?.categories ?? [])),
  });

  const { scored, notes, add } = createCandidates(catalogByUrl, excluded, multipliers);
  for (const entry of catalogEntries) {
    if (excluded(entry.url)) continue;
    const s = scoreCandidate(entry, ctx);
    if (s) scored.set(entry.url, s);
  }

  // Optional AniTube «Схоже аніме» boost
  for (const item of similar) {
    const source = historyById.get(item.from_title_id);
    if (!source) continue;
    add({
      url: item.related_url,
      boost: similarBoost(source),
      source,
      note: `AniTube схоже з «${source.name}»`,
      stub: () => ({
        url: item.related_url,
        name: item.related_name,
        posterUrl: item.related_poster,
      }),
    });
  }

  try {
    await applyAniHubSimilar(history, historyMaps, add);
  } catch {
    // AniHub enrichment is optional; keep AniTube recommendations intact.
  }

  try {
    await applyMalSimilar(malAnchors(history, anchors, historyMaps), add);
  } catch {
    // MAL signal is optional.
  }

  const ranked = [...scored.values()]
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || compareUk(a.entry.name, b.entry.name));
  const picked = mmrRerank(ranked, limit, ctx.weights, MMR_LAMBDA);

  // Map enrich is optional — never block catalog recommendations.
  const maps = await listAniHubMapsByUrls(picked.map((s) => s.entry.url)).catch(
    (): AniHubMaps => new Map(),
  );

  return picked.map((s) => {
    const map = maps.get(s.entry.url);
    const categories = s.entry.categories.length
      ? s.entry.categories
      : parseJsonArray(map?.genres_json);
    return {
      url: s.entry.url,
      name: s.entry.name,
      posterUrl: s.entry.posterUrl || map?.poster_url || null,
      reason: formatReason(s, sharedWithLists(s, ctx), categories, notes.get(s.entry.url)),
      categories,
      animeType: s.entry.animeType,
      completion: s.entry.completion,
      hasUkrainianDub: map?.has_ukrainian_dub === 1,
      parts: roundParts(s.parts),
    };
  });
}

function roundParts(parts: ScoreParts): ScoreParts {
  const out = { ...parts };
  for (const k of PART_KEYS) out[k] = Math.round(parts[k] * 1000) / 1000;
  return out;
}
