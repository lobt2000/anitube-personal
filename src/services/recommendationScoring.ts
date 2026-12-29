/**
 * Pure content-based scoring for «Для вас». No React Native / DB imports so it
 * can be unit-tested under plain Node (see scripts/test-recommendation-scoring.ts).
 *
 * Pipeline:
 *  1. Every catalog candidate is compared with every "anchor" (a title from the
 *     user's lists). Genres and dub teams use IDF weights, so sharing a rare
 *     genre/team says more than sharing a ubiquitous one. Anchors are weighted
 *     by list status, ★, and how recently the user opened them.
 *  2. External "similar" signals (AniTube «Схоже», AniHub, MyAnimeList) add on top.
 *  3. Each score is kept as a breakdown (`parts`); per-part multipliers learned
 *     from the user's add/hide feedback re-weight it.
 *  4. MMR re-ranking trades a little relevance for variety in the final list.
 */
import { compareUk } from '../lib/collate';
import type { CatalogSummary } from '../db/types';

export const WEIGHTS = {
  watching: 2,
  completed: 1,
  planned: 0.5,
  favoriteMultiplier: 1.5,
  genre: 10,
  translationPerShared: 3,
  maxSharedTranslations: 3,
  sameType: 1,
  sameCompletion: 0.5,
  droppedPenalty: 4,
  /** Hidden recs are a weaker "no" than dropping a title you started. */
  hiddenPenalty: 1.5,
  yearProximityYears: 5,
  yearProximityBoost: 0.4,
  /** Opened-in-app recency: up to +50%, half-life ≈ 62 days (τ = 90). */
  recencyMaxBoost: 0.5,
  recencyTauDays: 90,
} as const;

const MAX_REASON_SOURCES = 3;
const MAX_REASON_SHARED_GENRES = 3;
const MAX_REASON_TRANSLATIONS = 2;

/** Score components; penalties are stored as negative values. */
export const PART_KEYS = [
  'genre',
  'translation',
  'type',
  'completion',
  'rating',
  'year',
  'similar',
  'mal',
  'dropped',
  'hidden',
] as const;
export type PartKey = (typeof PART_KEYS)[number];
export type ScoreParts = Record<PartKey, number>;
export type Multipliers = Record<PartKey, number>;

export const emptyParts = (): ScoreParts =>
  Object.fromEntries(PART_KEYS.map((k) => [k, 0])) as ScoreParts;
export const neutralMultipliers = (): Multipliers =>
  Object.fromEntries(PART_KEYS.map((k) => [k, 1])) as Multipliers;

export function totalScore(parts: ScoreParts, m: Multipliers): number {
  let s = 0;
  for (const k of PART_KEYS) s += parts[k] * m[k];
  return s;
}

/** Token → informativeness weight (inverse document frequency). */
export type TokenWeights = Map<string, number>;

/** A set of tokens with their weights worked out once: comparing two allocates nothing. */
export type TokenSet = {
  tokens: Set<string>;
  list: string[];
  weights: number[];
  /** Sum of `weights`. */
  mass: number;
};

/** A title from the user's lists that candidates are compared with. */
export type Anchor = {
  name: string;
  weight: number;
  categories: Set<string>;
  translations: Set<string>;
  animeType: string | null;
  completion: string | null;
  year: number | null;
};

type Source = { name: string; contrib: number };

export type Scored = {
  entry: CatalogSummary;
  score: number;
  parts: ScoreParts;
  /** The strongest ones, best first. */
  sources: Source[];
  /** False when it is known only from a «similar» signal, not from comparing it with the lists. */
  fromLists: boolean;
};

/**
 * Smoothed IDF: ln((N + 1) / (df + 1)) + 1. Always ≥ 1, so a shared token never
 * counts as zero, but rare tokens weigh up to ~ln(N) more.
 */
export function buildTokenWeights(lists: string[][]): TokenWeights {
  const df = new Map<string, number>();
  for (const list of lists) {
    for (const g of new Set(list)) df.set(g, (df.get(g) ?? 0) + 1);
  }
  const n = lists.length;
  const out: TokenWeights = new Map();
  for (const [g, count] of df) out.set(g, Math.log((n + 1) / (count + 1)) + 1);
  return out;
}

export function buildGenreWeights(entries: { categories: string[] }[]): TokenWeights {
  return buildTokenWeights(entries.map((e) => e.categories));
}

/** Fallback weight for tokens not seen in the catalog (e.g. AniHub-only genres). */
function tokenWeight(weights: TokenWeights, token: string): number {
  return weights.get(token) ?? 1;
}

export function tokenSet(tokens: Iterable<string>, weights: TokenWeights): TokenSet {
  const set = new Set(tokens);
  const list = [...set];
  const own = list.map((token) => tokenWeight(weights, token));
  return { tokens: set, list, weights: own, mass: own.reduce((sum, w) => sum + w, 0) };
}

/** Σ w(g) over A∩B / Σ w(g) over A∪B. Equals plain Jaccard when all weights are 1. */
export function weightedJaccard(a: TokenSet, b: TokenSet): number {
  const [small, big] = a.list.length <= b.list.length ? [a, b] : [b, a];
  let inter = 0;
  for (let i = 0; i < small.list.length; i++) {
    if (big.tokens.has(small.list[i])) inter += small.weights[i];
  }
  return inter === 0 ? 0 : inter / (a.mass + b.mass - inter);
}

/**
 * Dub-team informativeness relative to the average team, clamped to [0.25, 2]:
 * a team that voices half the catalog barely counts; a niche team counts double.
 */
export function relativeTokenWeight(
  weights: TokenWeights,
  meanWeight: number,
  token: string,
): number {
  if (meanWeight <= 0) return 1;
  return Math.min(2, Math.max(0.25, tokenWeight(weights, token) / meanWeight));
}

export function meanWeight(weights: TokenWeights): number {
  if (!weights.size) return 1;
  let s = 0;
  for (const w of weights.values()) s += w;
  return s / weights.size;
}

function intersect(a: Set<string>, b: Set<string>, cap: number): string[] {
  const out: string[] = [];
  if (!a.size || !b.size) return out;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) {
    if (big.has(x)) {
      out.push(x);
      if (out.length >= cap) break;
    }
  }
  return out;
}

/** 1 + up to 50% for titles opened recently in the app; 1 when never opened. */
export function recencyMultiplier(lastOpenedIso: string | null | undefined, now = Date.now()): number {
  if (!lastOpenedIso) return 1;
  const t = Date.parse(lastOpenedIso);
  if (!Number.isFinite(t)) return 1;
  const days = Math.max(0, (now - t) / 86_400_000);
  return 1 + WEIGHTS.recencyMaxBoost * Math.exp(-days / WEIGHTS.recencyTauDays);
}

function ratingBoost(
  rating: number | null | undefined,
  ratingCount: number | null | undefined,
): number {
  if (rating == null || ratingCount == null || ratingCount < 0) return 0;
  return Math.min(2, (rating / 10) * Math.log10(ratingCount + 1));
}

function yearProximityBoost(
  candidateYear: number | null | undefined,
  anchorYears: number[],
): number {
  if (candidateYear == null || !anchorYears.length) return 0;
  let best = Infinity;
  for (const y of anchorYears) {
    const d = Math.abs(candidateYear - y);
    if (d < best) best = d;
  }
  return best <= WEIGHTS.yearProximityYears ? WEIGHTS.yearProximityBoost : 0;
}

export type ScoringInput = {
  anchors: Anchor[];
  /** Genres of dropped titles and of hidden recommendations. */
  dropped: Set<string>[];
  hidden: Set<string>[];
  /** Genre IDF */
  weights: TokenWeights;
  /** Dub-team IDF (optional; flat weights when absent) */
  translationWeights?: TokenWeights;
  multipliers?: Multipliers;
};

export type ScoringContext = {
  anchors: { anchor: Anchor; categories: TokenSet }[];
  anchorYears: number[];
  dropped: TokenSet[];
  hidden: TokenSet[];
  weights: TokenWeights;
  /** relativeTokenWeight of every dub team; null = flat weights. */
  teamWeights: Map<string, number> | null;
  multipliers: Multipliers;
};

/** Everything that is the same for all candidates, worked out once per build. */
export function createScoringContext(input: ScoringInput): ScoringContext {
  const { anchors, weights, translationWeights } = input;
  let teamWeights: ScoringContext['teamWeights'] = null;
  if (translationWeights) {
    const mean = meanWeight(translationWeights);
    const teams = new Set([
      ...translationWeights.keys(),
      ...anchors.flatMap((a) => [...a.translations]),
    ]);
    teamWeights = new Map(
      [...teams].map((team) => [team, relativeTokenWeight(translationWeights, mean, team)]),
    );
  }
  const negatives = (sets: Set<string>[]) =>
    sets.filter((set) => set.size > 0).map((set) => tokenSet(set, weights));
  return {
    anchors: anchors.map((anchor) => ({
      anchor,
      categories: tokenSet(anchor.categories, weights),
    })),
    // Only the nearest year counts, so duplicates are dropped.
    anchorYears: [...new Set(anchors.map((a) => a.year).filter((y): y is number => y != null))],
    dropped: negatives(input.dropped),
    hidden: negatives(input.hidden),
    weights,
    teamWeights,
    multipliers: input.multipliers ?? neutralMultipliers(),
  };
}

type Match = {
  anchor: Anchor;
  genre: number;
  translation: number;
  type: number;
  completion: number;
  sharedTranslations: string[];
  /** What it adds to the score, multipliers included. */
  contrib: number;
};

const NONE: string[] = [];

/** Compare a candidate with every anchor. `match` is reused between calls: copy what you keep. */
function forEachMatch(
  entry: CatalogSummary,
  categories: TokenSet,
  ctx: ScoringContext,
  visit: (match: Readonly<Match>) => void,
): void {
  const m = ctx.multipliers;
  const translations = new Set(entry.translations);
  const { animeType } = entry;
  const completion = entry.completion === 'unknown' ? null : entry.completion;
  const match = {} as Match;

  for (const { anchor, categories: anchorCategories } of ctx.anchors) {
    const w = anchor.weight;
    match.anchor = anchor;
    match.genre = weightedJaccard(categories, anchorCategories) * WEIGHTS.genre * w;
    match.sharedTranslations =
      translations.size && anchor.translations.size
        ? intersect(translations, anchor.translations, WEIGHTS.maxSharedTranslations)
        : NONE;
    match.translation = 0;
    for (const team of match.sharedTranslations) {
      match.translation += WEIGHTS.translationPerShared * (ctx.teamWeights?.get(team) ?? 1) * w;
    }
    match.type = animeType && animeType === anchor.animeType ? WEIGHTS.sameType * w : 0;
    match.completion =
      completion && completion === anchor.completion ? WEIGHTS.sameCompletion * w : 0;
    match.contrib =
      match.genre * m.genre +
      match.translation * m.translation +
      match.type * m.type +
      match.completion * m.completion;
    if (match.contrib > 0) visit(match);
  }
}

function negativePenalty(candidate: TokenSet, negatives: TokenSet[], perHit: number): number {
  let penalty = 0;
  for (const set of negatives) penalty += weightedJaccard(candidate, set) * perHit;
  return penalty;
}

/** The `cap` most frequent keys; ties in Ukrainian alphabetical order. */
export function topByCount(bag: Map<string, number>, cap: number): string[] {
  return [...bag.entries()]
    .sort((a, b) => b[1] - a[1] || compareUk(a[0], b[0]))
    .slice(0, cap)
    .map(([k]) => k);
}

/** Keep the `MAX_REASON_SOURCES` strongest, best first; of equals the earlier one stays ahead. */
function addSource(sources: Source[], name: string, contrib: number): void {
  if (sources.length === MAX_REASON_SOURCES) {
    if (contrib <= sources[sources.length - 1].contrib) return;
    sources.pop();
  }
  let at = sources.length;
  while (at > 0 && sources[at - 1].contrib < contrib) at -= 1;
  sources.splice(at, 0, { name, contrib });
}

/** Runs for the whole catalog; the texts for the few titles shown come from sharedWithLists. */
export function scoreCandidate(entry: CatalogSummary, ctx: ScoringContext): Scored | null {
  const categories = tokenSet(entry.categories, ctx.weights);
  const parts = emptyParts();
  const sources: Source[] = [];

  forEachMatch(entry, categories, ctx, (match) => {
    parts.genre += match.genre;
    parts.translation += match.translation;
    parts.type += match.type;
    parts.completion += match.completion;
    addSource(sources, match.anchor.name, match.contrib);
  });
  if (!sources.length) return null;

  parts.rating = ratingBoost(entry.rating, entry.ratingCount);
  parts.year = yearProximityBoost(entry.year, ctx.anchorYears);
  parts.dropped = -negativePenalty(categories, ctx.dropped, WEIGHTS.droppedPenalty);
  parts.hidden = -negativePenalty(categories, ctx.hidden, WEIGHTS.hiddenPenalty);

  const score = totalScore(parts, ctx.multipliers);
  return score > 0 ? { entry, score, parts, sources, fromLists: true } : null;
}

export type Shared = { genres: string[]; translations: string[] };

/** The genres and dub teams a recommendation shares with the user's titles most often. */
export function sharedWithLists(scored: Scored, ctx: ScoringContext): Shared {
  const genres = new Map<string, number>();
  const translations = new Map<string, number>();
  const count = (bag: Map<string, number>, key: string) => bag.set(key, (bag.get(key) ?? 0) + 1);
  if (scored.fromLists) {
    const categories = tokenSet(scored.entry.categories, ctx.weights);
    forEachMatch(scored.entry, categories, ctx, ({ anchor, sharedTranslations }) => {
      for (const genre of intersect(
        categories.tokens,
        anchor.categories,
        MAX_REASON_SHARED_GENRES,
      )) {
        count(genres, genre);
      }
      for (const team of sharedTranslations.slice(0, MAX_REASON_TRANSLATIONS)) {
        count(translations, team);
      }
    });
  }
  return {
    genres: topByCount(genres, MAX_REASON_SHARED_GENRES),
    translations: topByCount(translations, MAX_REASON_TRANSLATIONS),
  };
}

/** Add an external "similar to X" signal (AniTube «Схоже» / AniHub / MAL). */
export function addSimilarBoost(
  scored: Map<string, Scored>,
  url: string,
  boost: number,
  sourceName: string | null,
  fallbackEntry: () => CatalogSummary,
  options?: { part?: 'similar' | 'mal'; multipliers?: Multipliers },
): void {
  const part = options?.part ?? 'similar';
  const m = options?.multipliers ?? neutralMultipliers();
  const effective = boost * m[part];
  const existing = scored.get(url);
  if (existing) {
    existing.parts[part] += boost;
    existing.score += effective;
    if (sourceName) {
      existing.sources = [{ name: sourceName, contrib: effective }, ...existing.sources]
        .sort((a, b) => b.contrib - a.contrib)
        .slice(0, MAX_REASON_SOURCES);
    }
    return;
  }
  const parts = emptyParts();
  parts[part] = boost;
  scored.set(url, {
    entry: fallbackEntry(),
    score: effective,
    parts,
    sources: sourceName ? [{ name: sourceName, contrib: effective }] : [],
    fromLists: false,
  });
}

// ---------------------------------------------------------------------------
// Diversity: Maximal Marginal Relevance

/**
 * Greedy MMR: repeatedly pick argmax λ·relevance − (1−λ)·max-similarity-to-picked.
 * Relevance is the score normalized to [0,1]. λ=1 is plain top-N; lower values
 * spread picks across genres instead of returning 40 near-identical isekai.
 * O(limit × pool) similarity evaluations.
 */
export function mmrRerank(
  ranked: Scored[],
  limit: number,
  weights: TokenWeights,
  lambda = 0.75,
  poolFactor = 5,
): Scored[] {
  const pool = ranked.slice(0, Math.max(limit * poolFactor, limit));
  if (pool.length <= 1) return pool.slice(0, limit);
  const maxScore = Math.max(...pool.map((s) => s.score), 1e-9);
  const catSets = pool.map((s) => tokenSet(s.entry.categories, weights));
  const maxSim = new Array<number>(pool.length).fill(0);
  const used = new Array<boolean>(pool.length).fill(false);
  const picked: Scored[] = [];

  while (picked.length < limit && picked.length < pool.length) {
    let best = -1;
    let bestValue = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      const value = lambda * (pool[i].score / maxScore) - (1 - lambda) * maxSim[i];
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    if (best < 0) break;
    used[best] = true;
    picked.push(pool[best]);
    // Incrementally update each remaining item's similarity to the picked set.
    const chosen = pool[best].entry;
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      // Item-item similarity: genre overlap plus a small same-type term.
      const g = weightedJaccard(catSets[i], catSets[best]);
      const t = chosen.animeType && chosen.animeType === pool[i].entry.animeType ? 1 : 0;
      const sim = 0.8 * g + 0.2 * t;
      if (sim > maxSim[i]) maxSim[i] = sim;
    }
  }
  return picked;
}

// ---------------------------------------------------------------------------
// Feedback-based weight tuning

export type FeedbackSample = { label: 0 | 1; parts: Partial<ScoreParts> };

const MIN_FEEDBACK_PER_CLASS = 5;
/** Pseudo-count: with n samples the learned effect is scaled by n / (n + PRIOR). */
const FEEDBACK_PRIOR = 20;

/**
 * Learn per-part multipliers from add (1) / hide (0) feedback.
 * For each part, compare its mean among accepted vs hidden recommendations
 * (standardized, like a per-feature effect size). Parts that separate liked from
 * hidden items get up-weighted, misleading parts get down-weighted:
 *   m_k = clamp(exp(0.5 · d_k · n/(n+20)), 0.5, 2)
 * Neutral (all 1) until there are ≥5 samples of each label. Deliberately simple,
 * bounded and explainable rather than a fitted model on tiny data.
 */
export function learnMultipliers(samples: FeedbackSample[]): Multipliers {
  const m = neutralMultipliers();
  const pos = samples.filter((s) => s.label === 1);
  const neg = samples.filter((s) => s.label === 0);
  if (pos.length < MIN_FEEDBACK_PER_CLASS || neg.length < MIN_FEEDBACK_PER_CLASS) return m;

  const shrink = samples.length / (samples.length + FEEDBACK_PRIOR);
  for (const k of PART_KEYS) {
    const xs = (arr: FeedbackSample[]) => arr.map((s) => s.parts[k] ?? 0);
    const p = xs(pos);
    const n = xs(neg);
    const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    const mp = mean(p);
    const mn = mean(n);
    const all = [...p, ...n];
    const mu = mean(all);
    const sd = Math.sqrt(mean(all.map((x) => (x - mu) ** 2)));
    if (sd < 1e-9) continue; // part never varies — nothing to learn
    // Penalty parts are negative: a larger (less negative) value among positives
    // still means "this part's signal pointed the right way" → same formula.
    const d = (mp - mn) / sd;
    m[k] = Math.min(2, Math.max(0.5, Math.exp(0.5 * d * shrink)));
  }
  return m;
}

// ---------------------------------------------------------------------------

export function formatReason(
  scored: Scored,
  shared: Shared,
  categories: string[],
  similarNote?: string,
): string {
  const parts: string[] = [];
  const names = scored.sources.map((s) => `«${s.name}»`).join(', ');
  parts.push(names ? `Схоже на ${names}` : 'Схожий профіль');
  if (shared.genres.length) {
    parts.push(`спільні: ${shared.genres.join(', ')}`);
  } else if (categories.length) {
    parts.push(`жанри: ${categories.slice(0, 3).join(', ')}`);
  }
  if (shared.translations.length) {
    parts.push(`переклад: ${shared.translations.join(', ')}`);
  }
  if (scored.entry.rating != null) {
    parts.push(`рейтинг ${scored.entry.rating.toFixed(1)}`);
  }
  if (similarNote) parts.push(similarNote);
  return parts.join(' · ');
}

/** Minimal catalog entry for a title known only from a «similar» list. */
export function stubEntry(
  partial: Partial<CatalogSummary> & { url: string; name: string },
): CatalogSummary {
  return {
    posterUrl: null,
    year: null,
    completion: 'unknown',
    categories: [],
    translations: [],
    rating: null,
    ratingCount: null,
    animeType: null,
    ...partial,
  };
}
