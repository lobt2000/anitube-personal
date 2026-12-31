import type { SQLiteDatabase } from 'expo-sqlite';
import { CLEAR_FALSE_NEW_SQL, FALSE_NEW_KEY } from './queries';
import { SITE_SYNC_DDL } from './siteSyncQueue';

const SCHEMA_DDL = `
  CREATE TABLE IF NOT EXISTS titles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    anitube_url TEXT NOT NULL UNIQUE,
    news_id TEXT,
    name TEXT NOT NULL,
    poster_url TEXT,
    genres_json TEXT NOT NULL DEFAULT '[]',
    episodes_current INTEGER NOT NULL DEFAULT 0,
    episodes_total INTEGER,
    last_checked_at TEXT,
    last_notified_episodes INTEGER NOT NULL DEFAULT 0,
    last_seen_episodes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'watching',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    has_unread INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title_id INTEGER NOT NULL,
    event TEXT NOT NULL,
    at TEXT NOT NULL,
    note TEXT,
    FOREIGN KEY(title_id) REFERENCES titles(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS similar_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_title_id INTEGER NOT NULL,
    related_url TEXT NOT NULL,
    related_name TEXT NOT NULL,
    related_poster TEXT,
    UNIQUE(from_title_id, related_url),
    FOREIGN KEY(from_title_id) REFERENCES titles(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    news_id TEXT,
    anitube_url TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    poster_url TEXT,
    year INTEGER,
    episodes_current INTEGER NOT NULL DEFAULT 0,
    episodes_total INTEGER,
    completion TEXT NOT NULL DEFAULT 'unknown',
    categories_json TEXT NOT NULL DEFAULT '[]',
    translations_json TEXT NOT NULL DEFAULT '[]',
    voice_actors_json TEXT NOT NULL DEFAULT '[]',
    rating REAL,
    rating_count INTEGER,
    description TEXT,
    age_rating TEXT,
    anime_type TEXT,
    dub_sub_label TEXT,
    last_list_note TEXT,
    scraped_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_catalog_news_id ON catalog(news_id);
  CREATE INDEX IF NOT EXISTS idx_catalog_completion ON catalog(completion);
  CREATE TABLE IF NOT EXISTS catalog_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    max_page INTEGER NOT NULL DEFAULT 1,
    last_incremental_at TEXT,
    last_full_import_at TEXT,
    entry_count INTEGER NOT NULL DEFAULT 0,
    catalog_version TEXT
  );
  INSERT OR IGNORE INTO catalog_meta (id, max_page, entry_count) VALUES (1, 1, 0);
  CREATE TABLE IF NOT EXISTS recommendation_hidden (
    anitube_url TEXT PRIMARY KEY NOT NULL,
    name TEXT,
    hidden_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_history_title_at ON history(title_id, at);
  CREATE INDEX IF NOT EXISTS idx_titles_status ON titles(status);
  -- Explicit feedback on recommendations (added / hidden), used to tune weights.
  CREATE TABLE IF NOT EXISTS rec_feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    anitube_url TEXT NOT NULL,
    label INTEGER NOT NULL,
    parts_json TEXT NOT NULL,
    at TEXT NOT NULL
  );
  -- Cached MyAnimeList (Jikan) recommendations per MAL id.
  CREATE TABLE IF NOT EXISTS jikan_recs_cache (
    mal_id INTEGER PRIMARY KEY NOT NULL,
    recs_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  -- Episode lists for the app's own player page (fetched_at in ms).
  CREATE TABLE IF NOT EXISTS playlists (
    news_id TEXT PRIMARY KEY NOT NULL,
    tracks_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );
`;

/** Columns added after the first release, applied in order on open. */
const TITLE_MIGRATIONS: [string, string][] = [
  ['is_favorite', 'INTEGER NOT NULL DEFAULT 0'],
  // Last episode the user marked as watched (0 = none). Drives "continue watching".
  ['watched_episode', 'INTEGER NOT NULL DEFAULT 0'],
  // 1 = no new-episode / airing notifications for this title.
  ['notify_muted', 'INTEGER NOT NULL DEFAULT 0'],
  ['last_opened_at', 'TEXT'],
  // When the released episode count last grew (drives the "recently updated" sort).
  ['last_episode_at', 'TEXT'],
  // Last full page read by the update scan; list pages cover the rest (see listCheck).
  ['last_full_check_at', 'TEXT'],
  // Dub and player last watched (tab labels) and how many episodes that dub has.
  ['track_json', 'TEXT'],
  ['dub_episodes', 'INTEGER NOT NULL DEFAULT 0'],
  // Where the video was left.
  ['play_episode', 'INTEGER NOT NULL DEFAULT 0'],
  ['play_time', 'INTEGER NOT NULL DEFAULT 0'],
];

/** Create what is missing and bring older installs up to date. */
export async function applySchema(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(SCHEMA_DDL);
  await db.execAsync(SITE_SYNC_DDL);
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(titles)');
  const existing = new Set(columns.map((column) => column.name));
  for (const [column, ddl] of TITLE_MIGRATIONS) {
    if (!existing.has(column)) await db.execAsync(`ALTER TABLE titles ADD COLUMN ${column} ${ddl}`);
  }
  // Statuses as the first versions stored them.
  await db.runAsync(`UPDATE titles SET status = 'watching' WHERE status = 'ongoing'`);
  await db.runAsync(`UPDATE titles SET status = 'completed' WHERE status = 'finished'`);
  await db.runAsync(CLEAR_FALSE_NEW_SQL);
  await db.runAsync('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', [
    FALSE_NEW_KEY,
    new Date().toISOString(),
  ]);
}
