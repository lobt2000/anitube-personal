import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CONTINUE_WHERE, FILTER_COUNTS_SQL } from '../src/db/queries';
import { LIST_FILTERS, parseListFilter } from '../src/lib/listFilter';

assert.equal(parseListFilter('favorites'), 'favorites');
assert.equal(parseListFilter('continue'), 'continue');
assert.equal(parseListFilter(null), 'watching');
assert.equal(parseListFilter('ongoing'), 'watching', 'a legacy status has no chip');

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE titles (
  id INTEGER PRIMARY KEY, status TEXT, is_favorite INTEGER, has_unread INTEGER,
  episodes_current INTEGER, watched_episode INTEGER, last_opened_at TEXT)`);

const empty = db.prepare(FILTER_COUNTS_SQL).get() as Record<string, number>;
assert.deepEqual(Object.values(empty).map(Number), LIST_FILTERS.map(() => 0), 'zeros, not NULLs');

db.exec(`INSERT INTO titles VALUES
  (1, 'watching', 1, 0, 7, 4, NULL),
  (2, 'watching', 0, 0, 7, 7, '2026-12-01'),
  (3, 'watching', 0, 0, 7, 0, NULL),
  (4, 'watching', 0, 1, 7, 0, NULL),
  (5, 'planned', 1, 1, 7, 2, NULL),
  (6, 'dropped', 0, 0, 7, 0, NULL)`);
const counts = db.prepare(FILTER_COUNTS_SQL).get() as Record<string, number>;
assert.deepEqual(
  Object.fromEntries(LIST_FILTERS.map((f) => [f.key, counts[f.key]])),
  { continue: 2, watching: 4, planned: 1, completed: 0, on_hold: 0, dropped: 1, favorites: 2, all: 6 },
);
const continued = db.prepare(`SELECT id FROM titles WHERE ${CONTINUE_WHERE} ORDER BY id`).all();
assert.deepEqual(continued.map((r) => r.id), [1, 4], 'the count matches the list');

console.log('ok: list filters');
