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
import type { CatalogEntry } from '../db/types';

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

export const MAX_REASON_SOURCES = 3;
export const MAX_REASON_SHARED_GENRES = 3;
export const MAX_REASON_TRANSLATIONS = 2;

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

export type Features = {
  categories: Set<string>;
  translations: Set<string>;
  animeType: string | null;
  completion: string | null;
};

export type Anchor = Features & {
  name: string;
  weight: number;
  year: number | null;
};

export type Scored = {
  entry: CatalogEntry;
  score: number;
  parts: ScoreParts;
  sources: { name: string; contrib: number }[];
  sharedGenres: string[];
  sharedTranslations: string[];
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

/**
 * Σ w(g) over A∩B / Σ w(g) over A∪B. Equals plain Jaccard when all weights are 1.
 * Works on pre-built Sets so the hot loop allocates nothing.
 */
export function weightedJaccard(a: Set<string>, b: Set<string>, weights: TokenWeights): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  let union = 0;
  for (const g of a) {
    const w = tokenWeight(weights, g);
    union += w;
    if (b.has(g)) inter += w;
  }
  if (inter === 0) return 0;
  for (const g of b) if (!a.has(g)) union += tokenWeight(weights, g);
  return inter / union;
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

export function toFeatures(e: {
  categories: string[];
  translations: string[];
  animeType: string | null;
  completion: string | null;
}): Features {
  return {
    categories: new Set(e.categories),
    translations: new Set(e.translations),
    animeType: e.animeType,
    completion: e.completion,
  };
}

/** 1 + up to 50% for titles opened recently in the app; 1 when never opened. */
export function recencyMultiplier(lastOpenedIso: string | null | undefined, now = Date.now()): number {
  if (!lastOpenedIso) return 1;
  const t = Date.parse(lastOpenedIso);
  if (!Number.isFinite(t)) return 1;
  const days = Math.max(0, (now - t) / 86_400_000);
  return 1 + WEIGHTS.recencyMaxBoost * Math.exp(-days / WEIGHTS.recencyTauDays);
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
  return best <= WEIGHTS.yearProximityYears ? WEIGHTS.yearProximityBoost : 0;
}

export type ScoringContext = {
  anchors: Anchor[];
  anchorYears: number[];
  dropped: Set<string>[];
  hidden: Set<string>[];
  /** Genre IDF */
  weights: TokenWeights;
  /** Dub-team IDF (optional; flat weights when absent) */
  translationWeights?: TokenWeights;
  /** meanWeight(translationWeights), computed once per build instead of per candidate. */
  translationMean?: number;
  multipliers?: Multipliers;
};

type AnchorPart = {
  genre: number;
  translation: number;
  type: number;
  completion: number;
  sharedGenres: string[];
  sharedTranslations: string[];
};

export function scoreAgainstAnchor(
  candidate: Features,
  anchor: Anchor,
  weights: TokenWeights,
  translationWeights?: TokenWeights,
  translationMean = 1,
): AnchorPart {
  const w = anchor.weight;
  const jac = weightedJaccard(candidate.categories, anchor.categories, weights);

  const sharedTranslations = intersect(
    candidate.translations,
    anchor.translations,
    WEIGHTS.maxSharedTranslations,
  );
  let translation = 0;
  for (const t of sharedTranslations) {
    const rel = translationWeights
      ? relativeTokenWeight(translationWeights, translationMean, t)
      : 1;
    translation += WEIGHTS.translationPerShared * rel * w;
  }

  const type =
    candidate.animeType && candidate.animeType === anchor.animeType ? WEIGHTS.sameType * w : 0;
  const completion =
    candidate.completion &&
    candidate.completion !== 'unknown' &&
    candidate.completion === anchor.completion
      ? WEIGHTS.sameCompletion * w
      : 0;

  return {
    genre: jac * WEIGHTS.genre * w,
    translation,
    type,
    completion,
    // Reason text is only needed when the genres actually overlap.
    sharedGenres:
      jac > 0 ? intersect(candidate.categories, anchor.categories, MAX_REASON_SHARED_GENRES) : [],
    sharedTranslations: sharedTranslations.slice(0, MAX_REASON_TRANSLATIONS),
  };
}

export function negativePenalty(
  candidate: Features,
  negatives: Set<string>[],
  perHit: number,
  weights: TokenWeights,
): number {
  let penalty = 0;
  for (const cats of negatives) {
    const jac = weightedJaccard(candidate.categories, cats, weights);
    if (jac > 0) penalty += jac * perHit;
  }
  return penalty;
}

/** The `cap` most frequent keys; ties in Ukrainian alphabetical order. */
export function topByCount(bag: Map<string, number>, cap: number): string[] {
  return [...bag.entries()]
    .sort((a, b) => b[1] - a[1] || compareUk(a[0], b[0]))
    .slice(0, cap)
    .map(([k]) => k);
}

export function scoreCandidate(entry: CatalogEntry, ctx: ScoringContext): Scored | null {
  const m = ctx.multipliers ?? neutralMultipliers();
  const trMean =
    ctx.translationMean ?? (ctx.translationWeights ? meanWeight(ctx.translationWeights) : 1);
  const features = toFeatures(entry);
  const parts = emptyParts();
  const sources: { name: string; contrib: number }[] = [];
  const genreBag = new Map<string, number>();
  const translationBag = new Map<string, number>();

  for (const anchor of ctx.anchors) {
    const p = scoreAgainstAnchor(features, anchor, ctx.weights, ctx.translationWeights, trMean);
    const contrib =
      p.genre * m.genre + p.translation * m.translation + p.type * m.type + p.completion * m.completion;
    if (contrib <= 0) continue;
    parts.genre += p.genre;
    parts.translation += p.translation;
    parts.type += p.type;
    parts.completion += p.completion;
    sources.push({ name: anchor.name, contrib });
    for (const g of p.sharedGenres) genreBag.set(g, (genreBag.get(g) ?? 0) + 1);
    for (const t of p.sharedTranslations) translationBag.set(t, (translationBag.get(t) ?? 0) + 1);
  }
  if (!sources.length) return null;

  parts.rating = ratingBoost(entry.rating, entry.ratingCount);
  parts.year = yearProximityBoost(entry.year, ctx.anchorYears);
  parts.dropped = -negativePenalty(features, ctx.dropped, WEIGHTS.droppedPenalty, ctx.weights);
  parts.hidden = -negativePenalty(features, ctx.hidden, WEIGHTS.hiddenPenalty, ctx.weights);

  const score = totalScore(parts, m);
  if (score <= 0) return null;

  sources.sort((a, b) => b.contrib - a.contrib);
  return {
    entry,
    score,
    parts,
    sources: sources.slice(0, MAX_REASON_SOURCES),
    sharedGenres: topByCount(genreBag, MAX_REASON_SHARED_GENRES),
    sharedTranslations: topByCount(translationBag, MAX_REASON_TRANSLATIONS),
  };
}

/** Add an external "similar to X" signal (AniTube «Схоже» / AniHub / MAL). */
export function addSimilarBoost(
  scored: Map<string, Scored>,
  url: string,
  boost: number,
  sourceName: string | null,
  fallbackEntry: () => CatalogEntry,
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
    sharedGenres: [],
    sharedTranslations: [],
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
  const catSets = pool.map((s) => new Set(s.entry.categories));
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
      const g = weightedJaccard(catSets[i], catSets[best], weights);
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

export const MIN_FEEDBACK_PER_CLASS = 5;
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

export function formatReason(scored: Scored, categories: string[], similarNote?: string): string {
  const parts: string[] = [];
  const names = scored.sources.map((s) => `«${s.name}»`).join(', ');
  parts.push(names ? `Схоже на ${names}` : 'Схожий профіль');
  if (scored.sharedGenres.length) {
    parts.push(`спільні: ${scored.sharedGenres.join(', ')}`);
  } else if (categories.length) {
    parts.push(`жанри: ${categories.slice(0, 3).join(', ')}`);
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

/** Minimal catalog entry for a title known only from a «similar» list. */
export function stubEntry(
  partial: Partial<CatalogEntry> & { url: string; name: string },
): CatalogEntry {
  return {
    newsId: null,
    posterUrl: null,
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
    ...partial,
  };
}
