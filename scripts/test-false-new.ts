import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CLEAR_FALSE_NEW_SQL, FALSE_NEW_KEY } from '../src/db/queries';

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE titles (name TEXT, episodes_current INTEGER, episodes_total INTEGER,
    last_seen_episodes INTEGER, has_unread INTEGER, dub_episodes INTEGER,
    created_at TEXT, last_episode_at TEXT)`);
const DAY0 = '2026-12-24T21:52:08.000Z';
const add = (name: string, current: number, total: number | null, seen: number, at: string, dub = 0) =>
  db.prepare('INSERT INTO titles VALUES (?, ?, ?, ?, 1, ?, ?, ?)').run(name, current, total, seen, dub, DAY0, at);
add('finished, imported', 24, 24, 0, '2026-12-28T10:00:00.000Z');
add('airing, imported', 5, 12, 0, '2026-12-24T22:10:00.000Z');
add('new after the import', 6, 12, 0, '2026-12-30T10:00:00.000Z');
add('new, seen before', 24, 24, 23, '2026-12-25T10:00:00.000Z');
add('premiere', 1, 12, 0, '2026-12-25T10:00:00.000Z');
add('new in the dub', 12, 12, 0, '2026-12-24T22:10:00.000Z', 3);

const unread = () =>
  db.prepare('SELECT name FROM titles WHERE has_unread = 1 ORDER BY rowid').all().map((r) => r.name);
db.exec(CLEAR_FALSE_NEW_SQL);
const real = ['new after the import', 'new, seen before', 'premiere', 'new in the dub'];
assert.deepEqual(unread(), real);
assert.deepEqual(
  { ...db.prepare("SELECT last_seen_episodes s, last_episode_at a FROM titles WHERE name = 'finished, imported'").get() },
  { s: 24, a: null },
);

// Once only.
db.prepare('INSERT INTO settings VALUES (?, ?)').run(FALSE_NEW_KEY, DAY0);
add('later', 12, 12, 0, DAY0);
db.exec(CLEAR_FALSE_NEW_SQL);
assert.deepEqual(unread(), [...real, 'later']);

console.log('ok: false NEW');
