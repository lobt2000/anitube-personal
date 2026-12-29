import assert from 'node:assert/strict';
import { isNearEnd } from '../src/lib/playerOptions';
import { parseDubCounts } from '../src/anitube/parser';
import type { Track } from '../src/anitube/playerControls';
import {
  bestTrack,
  dubEpisodes,
  episodeIndex,
  latestEpisode,
  nextEpisode,
  parseLabels,
  startPosition,
  tabRows,
  tabTarget,
  teamOf,
} from '../src/lib/tracks';

const track = (id: string, labels: string[], count: number): Track => ({
  id,
  labels,
  episodes: Array.from({ length: count }, (_, i) => ({
    n: i + 1,
    label: `${i + 1} серія`,
    watched: false,
  })),
});
const tracks = [
  track('0_0_0_0', ['СУБТИТРИ', 'Рідний Голос', 'ПЛЕЄР ASHDI'], 12),
  track('0_0_1_0', ['СУБТИТРИ', 'Glass Moon', 'ПЛЕЄР MOON'], 12),
  track('0_1_0_0', ['ОЗВУЧЕННЯ', '4UA', 'ПЛЕЄР ASHDI'], 7),
  track('0_1_1_0', ['ОЗВУЧЕННЯ', 'Glass Moon', 'ПЛЕЄР ASHDI'], 9),
  track('0_1_1_1', ['ОЗВУЧЕННЯ', 'Glass Moon', 'ПЛЕЄР MOON'], 10),
];
const first = { id: '0_0_0_0', index: 0 };

// The closest dub: team, then player; dub and subtitles are never swapped
assert.equal(bestTrack(tracks, ['ОЗВУЧЕННЯ', 'Glass Moon', 'ПЛЕЄР MOON'])?.id, '0_1_1_1');
assert.equal(bestTrack(tracks, ['ОЗВУЧЕННЯ', 'glass  moon', 'ПЛЕЄР FENIX'])?.id, '0_1_1_0');
assert.equal(bestTrack(tracks, ['ОЗВУЧЕННЯ', 'Інша', 'ПЛЕЄР ASHDI'])?.id, '0_1_0_0');
assert.equal(bestTrack(tracks, ['ОЗВУЧЕННЯ', 'Рідний Голос', 'ПЛЕЄР TRG'])?.id, '0_1_0_0');
assert.equal(
  bestTrack([tracks[0]], ['ОЗВУЧЕННЯ', 'Рідний Голос', 'ПЛЕЄР ASHDI']),
  null,
  'no dub at all: the site keeps its choice',
);
assert.equal(bestTrack(tracks, ['Невідомо']), null);
assert.equal(teamOf(['ОЗВУЧЕННЯ', 'Glass Moon', 'ПЛЕЄР MOON']), 'Glass Moon');
assert.equal(teamOf(['ПЛЕЄР MOON']), null);

// The next episode, or the last one out in that dub
assert.equal(episodeIndex(tracks[2], 5), 4);
assert.equal(episodeIndex(tracks[2], 9), 6);
assert.equal(episodeIndex(tracks[2], 0), 0);

// A title the site knows nothing about
const usual = ['ОЗВУЧЕННЯ', 'Glass Moon', 'ПЛЕЄР MOON'];
assert.deepEqual(startPosition(tracks, first, usual, 1), { id: '0_1_1_1', index: 0 });
assert.deepEqual(startPosition(tracks, first, usual, 5), { id: '0_1_1_1', index: 4 });
assert.deepEqual(startPosition(tracks, first, null, 5), { id: '0_0_0_0', index: 4 });
assert.equal(startPosition(tracks, first, null, 1), null, 'already there');

// Tabs as on the page, and where they lead
const rows = tabRows(tracks, '0_1_1_1');
assert.deepEqual(
  rows.map((row) => row.map((t) => (t.selected ? `[${t.label}]` : t.label))),
  [
    ['СУБТИТРИ', '[ОЗВУЧЕННЯ]'],
    ['4UA', '[Glass Moon]'],
    ['ПЛЕЄР ASHDI', '[ПЛЕЄР MOON]'],
  ],
);
const at = { id: '0_1_1_1', index: 9 };
assert.deepEqual(tabTarget(tracks, at, '0_0'), { id: '0_0_1_0', index: 9 }, 'same team, same episode');
assert.deepEqual(tabTarget(tracks, at, '0_1_0'), { id: '0_1_0_0', index: 6 }, 'its last episode');
assert.deepEqual(tabTarget(tracks, at, '0_1_1_0'), { id: '0_1_1_0', index: 8 });
assert.equal(tabTarget(tracks, at, '0_9'), null);
assert.deepEqual(tabRows([track('0', [], 3)], '0'), [], 'a title without tabs');

assert.equal(latestEpisode(tracks, usual), 10, 'the best of its players');
assert.equal(latestEpisode(tracks, ['СУБТИТРИ', 'Glass Moon', 'ПЛЕЄР MOON']), 12);

// The page's «Додано» line
const added = (text: string) =>
  `<div class="anp-added"><i class="fa fa-bell" aria-hidden="true"></i><span>${text}</span></div>`;
const counts = parseDubCounts(added('Додано 10 СУБ 9 ОЗВ (Рідний Голос) / 7 ОЗВ (4UA) / 6 СУБ (LEGAT)'));
assert.deepEqual(counts, [
  { team: 'Рідний Голос', sub: 10, dub: 9 },
  { team: '4UA', sub: 0, dub: 7 },
  { team: 'LEGAT', sub: 6, dub: 0 },
]);
assert.deepEqual(parseDubCounts('<p>Додано вчора (автор)</p>'), []);
assert.deepEqual(parseDubCounts(added('Додано трейлер (автор)')), []);
assert.equal(dubEpisodes(counts, ['ОЗВУЧЕННЯ', 'рідний голос', 'ПЛЕЄР MOON']), 9);
assert.equal(dubEpisodes(counts, ['СУБТИТРИ', 'Рідний Голос', 'ПЛЕЄР MOON']), 10);
assert.equal(dubEpisodes(counts, ['ОЗВУЧЕННЯ', 'LEGAT', 'ПЛЕЄР MOON']), null, 'subtitles are not the dub');
assert.equal(dubEpisodes(counts, ['LEGAT', 'ПЛЕЄР MOON']), 6);
assert.equal(dubEpisodes(counts, ['ОЗВУЧЕННЯ', 'Немає', 'ПЛЕЄР MOON']), null);

assert.deepEqual(parseLabels('["ОЗВУЧЕННЯ","4UA"]'), ['ОЗВУЧЕННЯ', '4UA']);
for (const bad of [null, '', 'nope', '{}', '[]', '[1]']) assert.equal(parseLabels(bad), null);

// The next episode: only within the dub
{
  const episodes = [1, 2].map((n) => ({ n, label: `${n} серія`, watched: false }));
  const list: Track[] = [
    { id: '0_0', labels: ['A'], episodes },
    { id: '0_1', labels: ['B'], episodes },
  ];
  assert.deepEqual(nextEpisode(list, { id: '0_0', index: 0 }), {
    position: { id: '0_0', index: 1 },
    label: '2 серія',
  });
  assert.equal(nextEpisode(list, { id: '0_0', index: 1 }), null, 'the last one');
  assert.equal(nextEpisode(list, { id: '0_9', index: 0 }), null);
}

// ...offered two minutes before the end, on short episodes once they count as watched
assert.equal(isNearEnd(1319, 1440), false);
assert.equal(isNearEnd(1320, 1440), true);
assert.equal(isNearEnd(200, 300), false);
assert.equal(isNearEnd(255, 300), true);
assert.equal(isNearEnd(0, 0), false, 'the length is not known yet');

console.log('ok: tracks');
