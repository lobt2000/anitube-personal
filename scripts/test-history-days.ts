import assert from 'node:assert/strict';
import { dayTitle } from '../src/lib/day';
import { groupHistory } from '../src/lib/historyDays';

const now = new Date(2026, 11, 28, 0, 30).getTime(); // half past midnight, local
const iso = (day: number, h: number) => new Date(2026, 11, day, h).toISOString();

assert.equal(dayTitle(new Date(2026, 11, 28, 23).getTime(), now), 'Сьогодні');
assert.equal(dayTitle(new Date(2026, 11, 27, 1).getTime(), now), 'Вчора');
assert.equal(dayTitle(new Date(2026, 11, 29, 1).getTime(), now), 'Завтра');
assert.match(dayTitle(new Date(2026, 11, 21, 12).getTime(), now), /^Понеділок.*21/);
assert.doesNotMatch(dayTitle(new Date(2026, 11, 21, 12).getTime(), now), /2026/);
assert.match(dayTitle(new Date(2025, 11, 21, 12).getTime(), now), /2025/, 'another year is named');

const days = groupHistory(
  [
    { id: 1, opened_at: iso(28, 0) },
    { id: 2, opened_at: iso(27, 23) },
    { id: 3, opened_at: iso(27, 9) },
    { id: 4, opened_at: iso(21, 9) },
    { id: 5, opened_at: 'broken' },
  ],
  now,
);
assert.deepEqual(days.map((d) => d.data.map((i) => i.id)), [[1], [2, 3], [4], [5]]);
assert.deepEqual(days.slice(0, 2).map((d) => d.title), ['Сьогодні', 'Вчора']);
assert.equal(days[3].title, 'Раніше');
assert.deepEqual(groupHistory([], now), []);

console.log('ok: history by day');
