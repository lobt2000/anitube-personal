import assert from 'node:assert/strict';
import { buildUpdateNotificationContent } from '../src/services/notificationContent';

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

console.log('notificationContent tests passed');
