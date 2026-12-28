import assert from 'node:assert/strict';
import { buildUpdateNotificationContent, mergeNotices } from '../src/services/notificationContent';

assert.equal(buildUpdateNotificationContent([]), null);

const one = buildUpdateNotificationContent([{ name: 'Naruto', episodesCurrent: 12 }]);
assert.deepEqual(one, {
  title: 'Нова серія на AniTube',
  body: 'Naruto: зараз 12',
  data: { count: 1, names: ['Naruto'] },
});

const many = buildUpdateNotificationContent([
  { name: 'A', episodesCurrent: 2 },
  { name: 'B', episodesCurrent: 3 },
  { name: 'C', episodesCurrent: 4 },
  { name: 'D', episodesCurrent: 5 },
]);
assert.equal(many?.title, 'Нові серії на AniTube');
assert.equal(many?.body, '4 тайтли оновлено · A, B, C…');
assert.deepEqual(many?.data, { count: 4, names: ['A', 'B', 'C', 'D'] });

const two = buildUpdateNotificationContent([
  { name: 'A', episodesCurrent: 1 },
  { name: 'B', episodesCurrent: 2 },
]);
assert.equal(two?.body, '2 тайтли оновлено · A, B');

// A new episode in the user's dub says so; with a new episode of the title it is one notice
assert.deepEqual(
  buildUpdateNotificationContent([
    { name: 'A', episodesCurrent: 8, dub: { team: 'Glass Moon', episodes: 7 } },
  ]),
  {
    title: 'Нова серія у твоїй озвучці',
    body: 'A: серія 7 · Glass Moon',
    data: { count: 1, names: ['A'] },
  },
);
assert.deepEqual(
  mergeNotices(
    [
      { id: 1, name: 'A', episodesCurrent: 8 },
      { id: 2, name: 'A', episodesCurrent: 3 },
    ],
    [
      { id: 1, name: 'A', team: '4UA', episodes: 7 },
      { id: 3, name: 'C', team: 'Inari', episodes: 2 },
    ],
  ),
  [
    { name: 'A', episodesCurrent: 8, dub: { team: '4UA', episodes: 7 } },
    { name: 'A', episodesCurrent: 3 },
    { name: 'C', episodesCurrent: 2, dub: { team: 'Inari', episodes: 2 } },
  ],
);

console.log('notificationContent tests passed');
