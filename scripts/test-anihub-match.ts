import assert from 'node:assert/strict';
import { pickConfidentMatch } from '../src/anihub/match';
import { normalizeTitle } from '../src/anihub/titleKey';
import type { AniHubListItem } from '../src/db/types';

assert.equal(normalizeTitle('  Наруто!! '), 'наруто');
assert.equal(normalizeTitle('Naruto: Shippuuden'), 'naruto shippuuden');

function item(partial: Partial<AniHubListItem> & { id: number }): AniHubListItem {
  return {
    id: partial.id,
    mal_id: partial.mal_id ?? null,
    title_ukrainian: partial.title_ukrainian ?? null,
    title_original: partial.title_original ?? null,
    title_english: partial.title_english ?? null,
    type: partial.type ?? 'tv',
    year: partial.year ?? null,
    poster_url: partial.poster_url ?? null,
    banner_url: partial.banner_url ?? null,
    description: partial.description ?? null,
    genres: partial.genres ?? [],
    has_ukrainian_dub: partial.has_ukrainian_dub ?? null,
    episodes_count: partial.episodes_count ?? null,
  };
}

const naruto = item({
  id: 5480,
  mal_id: 20,
  title_ukrainian: 'Наруто',
  title_original: 'Naruto',
  title_english: 'Naruto',
  year: 2002,
  episodes_count: 220,
  has_ukrainian_dub: true,
  genres: ['Екшн'],
});
const ship = item({
  id: 5481,
  mal_id: 1735,
  title_ukrainian: 'Наруто: Ураганні хроніки',
  title_original: 'Naruto: Shippuuden',
  title_english: 'Naruto Shippuden',
  year: 2007,
  episodes_count: 500,
});

const exact = pickConfidentMatch('Наруто', [naruto, ship]);
assert.equal(exact?.item.id, 5480);
assert.equal(exact?.confidence, 'exact');

const byMal = pickConfidentMatch('wrong name', [naruto, ship], { malId: 20 });
assert.equal(byMal?.item.id, 5480);
assert.equal(byMal?.confidence, 'exact');

const none = pickConfidentMatch('Повне неіснуюче аніме XYZ', [naruto, ship]);
assert.equal(none, null);

const ambig = pickConfidentMatch('Something', [
  item({ ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 }),
  item({ ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 }),
]);
assert.equal(ambig, null);

const dis = pickConfidentMatch(
  'Something',
  [
    item({ ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 }),
    item({ ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 }),
  ],
  { year: 2007 },
);
assert.equal(dis?.item.id, 99);
assert.equal(dis?.confidence, 'disambiguated');

const typeDisambiguated = pickConfidentMatch(
  'Shared title',
  [
    item({
      id: 100,
      title_ukrainian: 'Shared title',
      type: 'tv',
    }),
    item({
      id: 101,
      title_ukrainian: 'Shared title',
      type: 'movie',
    }),
  ],
  { type: 'ТБ' },
);
assert.equal(typeDisambiguated?.item.id, 100);
assert.equal(typeDisambiguated?.confidence, 'disambiguated');

console.log('anihub match tests passed');
