/**
 * Exercises the real scoring module (src/services/recommendationScoring.ts).
 */
import assert from 'node:assert/strict';
import {
  addSimilarBoost,
  buildGenreWeights,
  buildTokenWeights,
  createScoringContext,
  emptyParts,
  learnMultipliers,
  meanWeight,
  mmrRerank,
  neutralMultipliers,
  recencyMultiplier,
  relativeTokenWeight,
  scoreCandidate,
  sharedWithLists,
  stubEntry,
  tokenSet,
  totalScore,
  weightedJaccard,
  type Anchor,
  type FeedbackSample,
  type Scored,
  type ScoringInput,
} from '../src/services/recommendationScoring';
import { parseJikanRecommendations } from '../src/mal/jikanParse';
import type { CatalogSummary } from '../src/db/types';

function entry(url: string, partial: Partial<CatalogSummary> = {}): CatalogSummary {
  return stubEntry({ url, name: url, ...partial });
}

function anchor(partial: Partial<Anchor> & { categories: string[] }): Anchor {
  return {
    name: 'anchor',
    weight: 2,
    translations: new Set(),
    animeType: null,
    completion: null,
    year: null,
    ...partial,
    categories: new Set(partial.categories),
  } as Anchor;
}

function scored(url: string, score: number, categories: string[], animeType = 'ТБ'): Scored {
  return {
    entry: entry(url, { categories, animeType }),
    score,
    parts: emptyParts(),
    sources: [],
    fromLists: true,
  };
}

// --- weightedJaccard equals plain Jaccard with unit weights
{
  const unit = new Map<string, number>();
  const similarity = (a: string[], b: string[]) =>
    weightedJaccard(tokenSet(a, unit), tokenSet(b, unit));
  assert.equal(similarity(['a', 'b'], ['b', 'c']), 1 / 3);
  assert.equal(similarity([], ['a']), 0);
  assert.equal(similarity([], []), 0);
  assert.equal(similarity(['a'], ['b']), 0);
  assert.equal(similarity(['a', 'b', 'c'], ['b']), similarity(['b'], ['a', 'b', 'c']));
}

// --- IDF: rare genre outweighs common genre
{
  const catalog = [
    ...Array.from({ length: 50 }, () => ({ categories: ['Комедія'] })),
    { categories: ['Махо-сьодзьо', 'Комедія'] },
  ];
  const w = buildGenreWeights(catalog);
  assert.ok(w.get('Махо-сьодзьо')! > w.get('Комедія')!, 'rare genre weighs more');
  assert.ok(w.get('Комедія')! >= 1, 'weights never drop below 1');
  const taste = tokenSet(['Махо-сьодзьо', 'Комедія'], w);
  assert.ok(
    weightedJaccard(tokenSet(['Махо-сьодзьо', 'Драма'], w), taste) >
      weightedJaccard(tokenSet(['Комедія', 'Драма'], w), taste),
  );
}

// --- Dub-team IDF: a team on every title counts less than a niche team
{
  const lists = [
    ...Array.from({ length: 40 }, (_, i) => ['BigTeam', i % 2 ? 'Other' : 'X']),
    ['BigTeam', 'Niche'],
  ];
  const tw = buildTokenWeights(lists);
  const mean = meanWeight(tw);
  assert.ok(relativeTokenWeight(tw, mean, 'Niche') > relativeTokenWeight(tw, mean, 'BigTeam'));
  assert.ok(relativeTokenWeight(tw, mean, 'BigTeam') >= 0.25, 'clamped low');
  assert.ok(relativeTokenWeight(tw, mean, 'Niche') <= 2, 'clamped high');

  const base = createScoringContext({
    anchors: [anchor({ categories: ['A'], translations: new Set(['BigTeam', 'Niche']) })],
    dropped: [],
    hidden: [],
    weights: new Map(),
    translationWeights: tw,
  });
  const viaBig = scoreCandidate(entry('big', { categories: ['A'], translations: ['BigTeam'] }), base)!;
  const viaNiche = scoreCandidate(entry('niche', { categories: ['A'], translations: ['Niche'] }), base)!;
  assert.ok(viaNiche.parts.translation > viaBig.parts.translation, 'niche team boosts more');
}

// --- Recency
{
  const now = Date.parse('2026-12-23T00:00:00Z');
  assert.equal(recencyMultiplier(null, now), 1);
  assert.ok(Math.abs(recencyMultiplier('2026-12-23T00:00:00Z', now) - 1.5) < 1e-9);
  assert.ok(recencyMultiplier('2026-11-23T00:00:00Z', now) > recencyMultiplier('2025-12-23T00:00:00Z', now));
  assert.ok(recencyMultiplier('2020-01-01T00:00:00Z', now) < 1.01, 'old opens decay to ~1');
}

// --- scoreCandidate: relevant beats irrelevant; dropped + hidden penalize; parts add up
{
  const weights = buildGenreWeights([{ categories: ['Ісекай', 'Фентезі'] }, { categories: ['Спорт'] }]);
  const base: ScoringInput = {
    anchors: [
      anchor({
        name: 'Taste',
        categories: ['Ісекай', 'Комедія', 'Фентезі'],
        translations: new Set(['Рідний Голос']),
        animeType: 'ТБ',
      }),
    ],
    dropped: [],
    hidden: [],
    weights,
  };
  const good = entry('good', {
    categories: ['Ісекай', 'Пригоди', 'Фентезі'],
    translations: ['Рідний Голос'],
    animeType: 'ТБ',
  });
  const bad = entry('bad', { categories: ['Спорт'], translations: ['Other'], animeType: 'OVA' });

  const score = (candidate: CatalogSummary, change: Partial<ScoringInput> = {}) =>
    scoreCandidate(candidate, createScoringContext({ ...base, ...change }));
  const g = score(good)!;
  assert.ok(g, 'relevant candidate scores');
  assert.equal(score(bad), null, 'unrelated candidate is dropped');
  assert.deepEqual(g.sources.map((s) => s.name), ['Taste']);
  const shared = sharedWithLists(g, createScoringContext(base));
  assert.deepEqual(shared, { genres: ['Ісекай', 'Фентезі'], translations: ['Рідний Голос'] });
  assert.ok(Math.abs(totalScore(g.parts, neutralMultipliers()) - g.score) < 1e-9, 'parts sum to score');

  const withDropped = score(good, { dropped: [new Set(['Ісекай', 'Фентезі'])] });
  const withHidden = score(good, { hidden: [new Set(['Ісекай', 'Фентезі'])] })!;
  assert.ok(!withDropped || withDropped.score < g.score, 'dropped genres penalize');
  assert.ok(withHidden.score < g.score, 'hidden genres penalize');
  assert.ok(!withDropped || withDropped.score < withHidden.score, 'dropping is the stronger signal');

  // Multipliers re-weight parts
  const noGenre = { ...neutralMultipliers(), genre: 0.5 };
  assert.ok(score(good, { multipliers: noGenre })!.score < g.score);
}

// --- The three strongest sources, best first; of equals the earlier one
{
  const titles = [1, 3, 2, 3, 5].map((weight, i) =>
    anchor({ name: `t${i}`, categories: ['A'], weight }),
  );
  const ctx = createScoringContext({ anchors: titles, dropped: [], hidden: [], weights: new Map() });
  const s = scoreCandidate(entry('e', { categories: ['A'] }), ctx)!;
  assert.deepEqual(s.sources.map((x) => x.name), ['t4', 't1', 't3']);
}

// --- addSimilarBoost merges into existing or creates a stub; tracks its part
{
  const map = new Map<string, Scored>();
  addSimilarBoost(map, 'x', 3, 'Src', () => entry('x'));
  assert.equal(map.get('x')!.score, 3);
  addSimilarBoost(map, 'x', 4, 'Other', () => entry('never'), { part: 'mal' });
  assert.equal(map.get('x')!.score, 7);
  assert.equal(map.get('x')!.parts.similar, 3);
  assert.equal(map.get('x')!.parts.mal, 4);
  assert.equal(map.get('x')!.sources[0].name, 'Other', 'sources sorted by contribution');
  assert.equal(map.get('x')!.entry.url, 'x', 'existing entry kept');
  // Known only from «similar» lists: nothing to say about shared genres.
  const none = createScoringContext({ anchors: [], dropped: [], hidden: [], weights: new Map() });
  assert.deepEqual(sharedWithLists(map.get('x')!, none), { genres: [], translations: [] });
}

// --- MMR: interleaves genres instead of returning a block of near-duplicates
{
  const w = new Map<string, number>();
  const ranked = [
    scored('i1', 10, ['Ісекай', 'Фентезі']),
    scored('i2', 9.9, ['Ісекай', 'Фентезі']),
    scored('i3', 9.8, ['Ісекай', 'Фентезі']),
    scored('d1', 9.0, ['Драма', 'Романтика'], 'Фільм'),
  ];
  const top2 = mmrRerank(ranked, 2, w, 0.75).map((s) => s.entry.url);
  assert.deepEqual(top2, ['i1', 'd1'], 'second pick is the different genre');
  const plain = mmrRerank(ranked, 2, w, 1).map((s) => s.entry.url);
  assert.deepEqual(plain, ['i1', 'i2'], 'λ=1 is plain top-N');
  assert.equal(mmrRerank(ranked, 10, w).length, 4, 'never more than available');
  assert.equal(mmrRerank([], 5, w).length, 0);
}

// --- learnMultipliers: neutral until enough data, then follows the evidence
{
  const neutral = learnMultipliers([{ label: 1, parts: { genre: 5 } }]);
  assert.deepEqual(neutral, neutralMultipliers(), 'neutral with too little feedback');

  // User adds titles recommended via MAL, hides ones driven only by dub team.
  const samples: FeedbackSample[] = [];
  for (let i = 0; i < 15; i++) {
    samples.push({ label: 1, parts: { genre: 5 + (i % 3), mal: 3, translation: 1 } });
    samples.push({ label: 0, parts: { genre: 5 + (i % 2), mal: 0, translation: 6 } });
  }
  const m = learnMultipliers(samples);
  assert.ok(m.mal > 1, `mal up-weighted (${m.mal})`);
  assert.ok(m.translation < 1, `translation down-weighted (${m.translation})`);
  assert.ok(m.mal <= 2 && m.translation >= 0.5, 'bounded');
  assert.equal(m.rating, 1, 'parts that never vary stay neutral');
}

// --- Jikan response parsing (shape from jikan-rest entry_recommendations schema)
{
  const recs = parseJikanRecommendations({
    data: [
      { entry: { mal_id: 1535, title: 'Death Note', url: 'x', images: {} }, url: 'y', votes: 120 },
      { entry: { title: 'no id' }, votes: 3 },
      { entry: { mal_id: '9253', title: 'Steins;Gate' } },
    ],
  });
  assert.deepEqual(recs, [
    { malId: 1535, title: 'Death Note', votes: 120 },
    { malId: 9253, title: 'Steins;Gate', votes: 0 },
  ]);
  assert.deepEqual(parseJikanRecommendations({ error: 'x' }), []);
  assert.deepEqual(parseJikanRecommendations(null), []);
}

console.log('ok: recommendation scoring');
