/**
 * Reproduces: existing anihub_map without mal_id must migrate before
 * indexes that reference mal_id are created.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyAniHubMapMigrations } from '../src/anihub/mapSchema.ts';

function wrap(db: DatabaseSync) {
  return {
    execAsync: async (sql: string) => {
      db.exec(sql);
    },
    getAllAsync: async <T,>(sql: string, params: unknown[] = []) => {
      const stmt = db.prepare(sql);
      return stmt.all(...params) as T[];
    },
  };
}

async function main() {
  // Old schema from before mal_id / meta columns existed
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE anihub_map (
      anitube_url TEXT PRIMARY KEY NOT NULL,
      anihub_id INTEGER,
      matched_name TEXT,
      confidence TEXT,
      last_attempt_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX idx_anihub_map_anihub_id ON anihub_map(anihub_id);
    INSERT INTO anihub_map (anitube_url, anihub_id, matched_name, confidence, last_attempt_at, updated_at)
    VALUES ('https://anitube.in.ua/1-test.html', 42, 'Test', 'exact', datetime('now'), datetime('now'));
  `);

  await applyAniHubMapMigrations(wrap(db));

  const cols = db.prepare('PRAGMA table_info(anihub_map)').all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  assert.ok(names.has('mal_id'), 'mal_id column must exist after migration');
  assert.ok(names.has('description'), 'description column must exist after migration');
  assert.ok(names.has('poster_url'), 'poster_url column must exist after migration');

  // Writes that reference mal_id must succeed
  db.prepare(
    `INSERT INTO anihub_map (
      anitube_url, anihub_id, mal_id, matched_name, confidence,
      description, banner_url, poster_url, genres_json, has_ukrainian_dub,
      meta_updated_at, last_attempt_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'https://anitube.in.ua/2-test.html',
    99,
    20,
    'Naruto',
    'exact',
    null,
    null,
    null,
    null,
    null,
    null,
    new Date().toISOString(),
    new Date().toISOString(),
  );

  const row = db
    .prepare('SELECT mal_id FROM anihub_map WHERE anitube_url = ?')
    .get('https://anitube.in.ua/2-test.html') as { mal_id: number };
  assert.equal(row.mal_id, 20);

  console.log('ok: anihub_map migrates mal_id before indexes');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
