/**
 * History must show one row per title (latest open), not every open event.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

/** Mirrors listHistory SQL used by the app. */
function listHistoryDeduped(
  db: DatabaseSync,
  limit = 100,
): { id: number; title_id: number; at: string; name: string }[] {
  // Keep in sync with listHistory() in src/db/database.ts
  return db
    .prepare(
      `SELECT h.id, h.title_id, h.event, h.at, h.note, t.name, t.poster_url, t.anitube_url
       FROM (
         SELECT *, ROW_NUMBER() OVER (
           PARTITION BY title_id ORDER BY datetime(at) DESC, id DESC
         ) AS rn
         FROM history
       ) h
       JOIN titles t ON t.id = h.title_id
       WHERE h.rn = 1
       ORDER BY datetime(h.at) DESC
       LIMIT ?`,
    )
    .all(limit) as { id: number; title_id: number; at: string; name: string }[];
}

function main() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE titles (
      id INTEGER PRIMARY KEY,
      anitube_url TEXT NOT NULL,
      name TEXT NOT NULL,
      poster_url TEXT
    );
    CREATE TABLE history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title_id INTEGER NOT NULL,
      event TEXT NOT NULL,
      at TEXT NOT NULL,
      note TEXT
    );
    INSERT INTO titles (id, anitube_url, name, poster_url) VALUES
      (1, 'https://a/1', 'Naruto', NULL),
      (2, 'https://a/2', 'One Piece', NULL);
    INSERT INTO history (title_id, event, at) VALUES
      (1, 'opened', '2026-12-01T10:00:00.000Z'),
      (1, 'opened', '2026-12-05T12:00:00.000Z'),
      (1, 'opened', '2026-12-08T18:00:00.000Z'),
      (2, 'opened', '2026-12-07T09:00:00.000Z'),
      (2, 'opened', '2026-12-09T11:00:00.000Z');
  `);

  const rows = listHistoryDeduped(db);
  assert.equal(rows.length, 2, 'one row per title');
  assert.equal(rows[0].title_id, 2);
  assert.equal(rows[0].at, '2026-12-09T11:00:00.000Z');
  assert.equal(rows[1].title_id, 1);
  assert.equal(rows[1].at, '2026-12-08T18:00:00.000Z');

  console.log('ok: history dedupes to last open per title');
}

main();
