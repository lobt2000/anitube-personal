/**
 * History must show one row per title (latest open), not every open event.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { HISTORY_SQL, RESTORE_HISTORY_SQL } from '../src/db/queries';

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

  const rows = db.prepare(HISTORY_SQL).all(100) as { id: number; opened_at: string; name: string }[];
  assert.equal(rows.length, 2, 'one row per title');
  assert.equal(rows[0].id, 2, 'the title id, not the history row id');
  assert.equal(rows[0].opened_at, '2026-12-09T11:00:00.000Z');
  assert.equal(rows[1].id, 1);
  assert.equal(rows[1].opened_at, '2026-12-08T18:00:00.000Z');

  // Removing a title from the history and undoing it brings back every row as it was.
  const before = db.prepare('SELECT * FROM history ORDER BY id').all();
  const removed = db.prepare('SELECT * FROM history WHERE title_id = 1').all();
  db.exec('DELETE FROM history WHERE title_id = 1');
  assert.equal(db.prepare(HISTORY_SQL).all(100).length, 1);
  db.prepare(RESTORE_HISTORY_SQL).run(JSON.stringify(removed));
  assert.deepEqual(db.prepare('SELECT * FROM history ORDER BY id').all(), before);

  console.log('ok: history dedupes to last open per title');
}

main();
