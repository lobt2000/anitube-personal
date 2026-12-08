import assert from 'node:assert/strict';
import { normalizeTitle, pickConfidentMatch } from '../src/anihub/match';
import type { AniHubListItem } from '../src/db/types';

assert.equal(normalizeTitle('  Наруто!! '), 'наруто');
assert.equal(normalizeTitle('Naruto: Shippuuden'), 'naruto shippuuden');

const naruto: AniHubListItem = {
  id: 5480,
  title_ukrainian: 'Наруто',
  title_original: 'Naruto',
  title_english: 'Naruto',
  type: 'tv',
  year: 2002,
  poster_url: null,
  episodes_count: 220,
};
const ship: AniHubListItem = {
  id: 5481,
  title_ukrainian: 'Наруто: Ураганні хроніки',
  title_original: 'Naruto: Shippuuden',
  title_english: 'Naruto Shippuden',
  type: 'tv',
  year: 2007,
  poster_url: null,
  episodes_count: 500,
};

const exact = pickConfidentMatch('Наруто', [naruto, ship]);
assert.equal(exact?.item.id, 5480);
assert.equal(exact?.confidence, 'exact');

const none = pickConfidentMatch('Повне неіснуюче аніме XYZ', [naruto, ship]);
assert.equal(none, null);

const ambig = pickConfidentMatch('Something', [
  { ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 },
  { ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 },
]);
assert.equal(ambig, null);

const dis = pickConfidentMatch(
  'Something',
  [
    { ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 },
    { ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 },
  ],
  { year: 2007 },
);
assert.equal(dis?.item.id, 99);
assert.equal(dis?.confidence, 'disambiguated');

const typeDisambiguated = pickConfidentMatch(
  'Shared title',
  [
    {
      ...naruto,
      id: 100,
      title_ukrainian: 'Shared title',
      title_original: null,
      title_english: null,
      type: 'tv',
    },
    {
      ...ship,
      id: 101,
      title_ukrainian: 'Shared title',
      title_original: null,
      title_english: null,
      type: 'movie',
    },
  ],
  { type: 'ТБ' },
);
assert.equal(typeDisambiguated?.item.id, 100);
assert.equal(typeDisambiguated?.confidence, 'disambiguated');

console.log('anihub match tests passed');
