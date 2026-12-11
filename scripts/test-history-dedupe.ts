/**
 * History UI should show one row per title (latest open), not every event.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

/** Mirrors listHistory SQL after the dedupe fix. */
const LIST_HISTORY_SQL = `
  SELECT h.id, h.title_id, h.event, h.at, h.note, t.name, t.poster_url, t.anitube_url
  FROM history h
  JOIN titles t ON t.id = h.title_id
  WHERE h.id = (
    SELECT h2.id FROM history h2
    WHERE h2.title_id = h.title_id
    ORDER BY datetime(h2.at) DESC, h2.id DESC
    LIMIT 1
  )
  ORDER BY datetime(h.at) DESC
  LIMIT ?
`;

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE titles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    poster_url TEXT,
    anitube_url TEXT NOT NULL
  );
  CREATE TABLE history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title_id INTEGER NOT NULL,
    event TEXT NOT NULL,
    at TEXT NOT NULL,
    note TEXT
  );
  INSERT INTO titles (id, name, poster_url, anitube_url) VALUES
    (1, 'Naruto', null, 'https://anitube.in.ua/1-naruto.html'),
    (2, 'One Piece', null, 'https://anitube.in.ua/2-onepiece.html');
  INSERT INTO history (title_id, event, at) VALUES
    (1, 'opened', '2026-12-01T10:00:00.000Z'),
    (1, 'opened', '2026-12-05T12:00:00.000Z'),
    (1, 'opened', '2026-12-10T08:00:00.000Z'),
    (2, 'opened', '2026-12-08T09:00:00.000Z'),
    (2, 'opened', '2026-12-09T11:00:00.000Z');
`);

const rows = db.prepare(LIST_HISTORY_SQL).all(100) as Array<{
  title_id: number;
  name: string;
  at: string;
}>;

assert.equal(rows.length, 2, 'one row per title');
assert.equal(rows[0].title_id, 1);
assert.equal(rows[0].at, '2026-12-10T08:00:00.000Z');
assert.equal(rows[1].title_id, 2);
assert.equal(rows[1].at, '2026-12-09T11:00:00.000Z');

console.log('ok: history dedupes to last open per title');
