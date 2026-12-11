/** SQLite helpers for anihub_map create/migrate (no React Native imports). */

export const ANIHUB_MAP_META_COLUMNS: [string, string][] = [
  ['mal_id', 'INTEGER'],
  ['description', 'TEXT'],
  ['banner_url', 'TEXT'],
  ['poster_url', 'TEXT'],
  ['genres_json', 'TEXT'],
  ['has_ukrainian_dub', 'INTEGER'],
  ['meta_updated_at', 'TEXT'],
];

export type AniHubMapSqlDb = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <T>(sql: string, params?: unknown[]) => Promise<T[]>;
};

/**
 * Create/migrate anihub_map. Columns must be added BEFORE indexes that
 * reference them — older installs created the table without mal_id/meta.
 */
export async function applyAniHubMapMigrations(db: AniHubMapSqlDb): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS anihub_map (
      anitube_url TEXT PRIMARY KEY NOT NULL,
      anihub_id INTEGER,
      mal_id INTEGER,
      matched_name TEXT,
      confidence TEXT,
      description TEXT,
      banner_url TEXT,
      poster_url TEXT,
      genres_json TEXT,
      has_ukrainian_dub INTEGER,
      meta_updated_at TEXT,
      last_attempt_at TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(anihub_map)');
  const names = new Set(cols.map((c) => c.name));
  for (const [col, typ] of ANIHUB_MAP_META_COLUMNS) {
    if (!names.has(col)) {
      await db.execAsync(`ALTER TABLE anihub_map ADD COLUMN ${col} ${typ}`);
    }
  }
  await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_anihub_map_anihub_id ON anihub_map(anihub_id);
    CREATE INDEX IF NOT EXISTS idx_anihub_map_mal_id ON anihub_map(mal_id);
  `);
}
