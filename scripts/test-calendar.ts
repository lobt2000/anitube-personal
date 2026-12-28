import assert from 'node:assert/strict';
import { groupCalendar, type CalendarItem } from '../src/anihub/calendar';

const now = new Date(2026, 11, 23, 12, 0).getTime(); // local noon
const at = (dayOffset: number, h: number, m = 0) =>
  new Date(2026, 11, 23 + dayOffset, h, m).getTime();

function item(id: number, airingAtMs: number, tracked: boolean, name = `T${id}`): CalendarItem {
  return {
    slot: { id, anihubId: id, episode: 1, airingAtMs, isUpcoming: true, titleUkrainian: name, titleOriginal: null },
    anitubeUrl: tracked ? `https://anitube.in.ua/${id}-x.html` : null,
    tracked,
    titleId: tracked ? id : null,
    name,
  };
}

const items = [
  item(1, at(1, 9), true),
  item(2, at(0, 18), false),
  item(3, at(0, 18), true, 'B'),
  item(4, at(-1, 1), true), // > 6h ago → dropped
  item(5, at(0, 8), false), // 4h ago → kept
];

const all = groupCalendar(items, { now });
assert.deepEqual(all.map((d) => d.title), ['Сьогодні', 'Завтра']);
assert.deepEqual(all[0].data.map((i) => i.slot.id), [5, 3, 2], 'by time, tracked first on ties');
assert.deepEqual(all[1].data.map((i) => i.slot.id), [1]);

const mine = groupCalendar(items, { now, onlyTracked: true });
assert.deepEqual(mine.flatMap((d) => d.data.map((i) => i.slot.id)), [3, 1]);

assert.deepEqual(groupCalendar([], { now }), []);
const later = groupCalendar([item(9, at(3, 10), true)], { now });
assert.ok(later[0].title !== 'Сьогодні' && later[0].title !== 'Завтра');

console.log('ok: calendar grouping');
