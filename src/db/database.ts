import * as SQLite from 'expo-sqlite';
import { isPlaceholderTitle } from '../anitube/parser';
import { parseJsonArray } from '../lib/json';
import { orderByFor, type ListSort } from '../lib/listSort';
import { SITE_SYNC_DDL } from './siteSyncQueue';
import type {
  HistoryEvent,
  HistoryRow,
  ParsedAnime,
  SimilarRow,
  TitleRow,
  TitleStatus,
} from './types';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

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
];

/** Anything that can run queries: the main connection or a transaction. */
export type DbExecutor = SQLite.SQLiteDatabase;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('anitube_personal.db');
      // busy_timeout: wait (instead of failing with "database is locked")
      // while a bulk exclusive transaction holds the write lock.
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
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
      `);
      await db.execAsync(SITE_SYNC_DDL);
      // migrate older installs: add any missing titles columns
      const cols = new Set(
        (await db.getAllAsync<{ name: string }>('PRAGMA table_info(titles)')).map((c) => c.name),
      );
      for (const [col, ddl] of TITLE_MIGRATIONS) {
        if (!cols.has(col)) await db.execAsync(`ALTER TABLE titles ADD COLUMN ${col} ${ddl}`);
      }
      await db.runAsync(`UPDATE titles SET status = 'watching' WHERE status = 'ongoing'`);
      await db.runAsync(`UPDATE titles SET status = 'completed' WHERE status = 'finished'`);
      return db;
    })();
    // Let a failed open be retried instead of caching the rejection forever.
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

/**
 * Run `task` in one exclusive transaction on a dedicated connection.
 * Keep tasks short: other writers wait (busy_timeout) until it commits.
 */
export async function withTransaction(task: (tx: DbExecutor) => Promise<void>): Promise<void> {
  const db = await getDb();
  await db.withExclusiveTransactionAsync(async (tx) => {
    // The transaction runs on a fresh connection that doesn't inherit our
    // PRAGMAs; BEGIN is deferred, so this applies before the first write lock.
    await tx.execAsync('PRAGMA busy_timeout = 5000');
    await task(tx);
  });
}

/** SQLite's default max host parameters is 999; stay well below it. */
const IN_CHUNK = 500;

/**
 * Rows matching any of `values` (deduped), queried in chunks under SQLite's
 * parameter limit. `sql` gets the "?,?,…" list for its IN (…).
 */
export async function selectIn<T>(
  values: readonly (string | number)[],
  sql: (placeholders: string) => string,
): Promise<T[]> {
  const unique = [...new Set(values)];
  if (!unique.length) return [];
  const db = await getDb();
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const part = unique.slice(i, i + IN_CHUNK);
    rows.push(...(await db.getAllAsync<T>(sql(part.map(() => '?').join(',')), part)));
  }
  return rows;
}

/**
 * Keep the list the user chose; only an unfinished «watching» title moves to
 * «completed» once every episode is out. (getDb() and parseBackup() rewrite the
 * legacy 'ongoing' / 'finished' values, so they never reach this.)
 */
function preserveStatusOnUpdate(
  current: number,
  total: number | null,
  previous?: TitleStatus,
): TitleStatus {
  const prev = previous ?? 'watching';
  if (prev !== 'watching') return prev;
  if (total != null && total > 0 && current >= total) return 'completed';
  return 'watching';
}

function getTitleByUrl(db: DbExecutor, url: string): Promise<TitleRow | null> {
  return db.getFirstAsync<TitleRow>('SELECT * FROM titles WHERE anitube_url = ?', [url]);
}

/** Insert a title; the episodes already out count as notified and seen. */
async function insertTitle(
  db: DbExecutor,
  title: {
    url: string;
    newsId: string | null;
    name: string;
    posterUrl: string | null;
    genresJson: string;
    episodesCurrent: number;
    episodesTotal: number | null;
    status: TitleStatus;
    favorite: boolean;
  },
): Promise<TitleRow> {
  const now = new Date().toISOString();
  const result = await db.runAsync(
    `INSERT INTO titles (
      anitube_url, news_id, name, poster_url, genres_json,
      episodes_current, episodes_total, last_checked_at,
      last_notified_episodes, last_seen_episodes, status, is_favorite, has_unread, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [
      title.url,
      title.newsId,
      title.name,
      title.posterUrl,
      title.genresJson,
      title.episodesCurrent,
      title.episodesTotal,
      now,
      title.episodesCurrent,
      title.episodesCurrent,
      title.status,
      title.favorite ? 1 : 0,
      now,
    ],
  );
  return (await getTitleById(Number(result.lastInsertRowId)))!;
}

export async function upsertTitleFromParsed(parsed: ParsedAnime): Promise<TitleRow> {
  const db = await getDb();
  const now = new Date().toISOString();
  const existing = await getTitleByUrl(db, parsed.url);

  const status = preserveStatusOnUpdate(
    parsed.episodesCurrent,
    parsed.episodesTotal,
    existing?.status,
  );
  const genresJson = JSON.stringify(parsed.genres);

  if (existing) {
    await db.runAsync(
      `UPDATE titles SET
        news_id = ?, name = ?, poster_url = ?, genres_json = ?,
        episodes_current = ?, episodes_total = ?, last_checked_at = ?, status = ?
       WHERE id = ?`,
      [
        parsed.newsId,
        parsed.name,
        parsed.posterUrl,
        genresJson,
        parsed.episodesCurrent,
        parsed.episodesTotal,
        now,
        status,
        existing.id,
      ],
    );
    await replaceSimilar(existing.id, parsed.similar);
    return (await getTitleById(existing.id))!;
  }

  const title = await insertTitle(db, {
    url: parsed.url,
    newsId: parsed.newsId,
    name: parsed.name,
    posterUrl: parsed.posterUrl,
    genresJson,
    episodesCurrent: parsed.episodesCurrent,
    episodesTotal: parsed.episodesTotal,
    status,
    favorite: false,
  });
  await replaceSimilar(title.id, parsed.similar);
  return title;
}

/** Replace a title's cached «Схоже аніме» rows atomically (one transaction). */
export async function replaceSimilar(
  titleId: number,
  similar: ParsedAnime['similar'],
): Promise<void> {
  await withTransaction(async (tx) => {
    await tx.runAsync('DELETE FROM similar_cache WHERE from_title_id = ?', [titleId]);
    for (const item of similar) {
      await tx.runAsync(
        `INSERT OR IGNORE INTO similar_cache (from_title_id, related_url, related_name, related_poster)
         VALUES (?, ?, ?, ?)`,
        [titleId, item.url, item.name, item.posterUrl],
      );
    }
  });
}

export async function getTitleById(id: number): Promise<TitleRow | null> {
  const db = await getDb();
  return db.getFirstAsync<TitleRow>('SELECT * FROM titles WHERE id = ?', [id]);
}

export async function listTitles(
  status?: TitleStatus | 'all' | 'favorites',
  sort?: ListSort,
): Promise<TitleRow[]> {
  const db = await getDb();
  let where = '';
  let params: string[] = [];
  // 'new_first' is the default sort: then each list keeps its own built-in order.
  let order = orderByFor('new_first');
  if (status === 'favorites') {
    where = 'WHERE is_favorite = 1';
    order = 'name ASC';
  } else if (status && status !== 'all') {
    where = 'WHERE status = ?';
    params = [status];
    if (status === 'watching') order = 'has_unread DESC, name ASC';
    else if (status === 'completed') order = 'name ASC';
  }
  if (sort && sort !== 'new_first') order = orderByFor(sort);
  return db.getAllAsync<TitleRow>(`SELECT * FROM titles ${where} ORDER BY ${order}`, params);
}

export async function countTitles(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM titles');
  return row?.count ?? 0;
}

/** Replace stored "Озв+Суб" (and similar badges) with the catalog title. */
export async function healPlaceholderTitles(): Promise<number> {
  const db = await getDb();
  // One joined read instead of a catalog lookup per title.
  const rows = await db.getAllAsync<{ id: number; name: string; catalog_name: string | null }>(
    `SELECT t.id, t.name, c.name AS catalog_name
     FROM titles t LEFT JOIN catalog c ON c.anitube_url = t.anitube_url`,
  );
  const fixes = rows.filter(
    (row) =>
      isPlaceholderTitle(row.name) &&
      row.catalog_name != null &&
      !isPlaceholderTitle(row.catalog_name),
  );
  for (const row of fixes) {
    await db.runAsync('UPDATE titles SET name = ? WHERE id = ?', [row.catalog_name, row.id]);
  }
  return fixes.length;
}

export async function upsertFromListItem(
  item: {
    url: string;
    name: string;
    posterUrl: string | null;
    episodesCurrent: number | null;
    episodesTotal: number | null;
    genres: string[];
  },
  status: TitleStatus,
  favorite = false,
): Promise<TitleRow> {
  const db = await getDb();
  const existing = await getTitleByUrl(db, item.url);
  // Looser than newsIdFromUrl (no ".html" needed): list scraping can yield such URLs.
  const newsId = item.url.match(/\/(\d+)-/)?.[1] ?? null;
  let name = item.name;
  if (isPlaceholderTitle(name)) {
    if (existing && !isPlaceholderTitle(existing.name)) {
      name = existing.name;
    } else {
      const catalog = await db.getFirstAsync<{ name: string }>(
        'SELECT name FROM catalog WHERE anitube_url = ?',
        [item.url],
      );
      if (catalog && !isPlaceholderTitle(catalog.name)) name = catalog.name;
    }
  }
  const episodesCurrent = item.episodesCurrent ?? existing?.episodes_current ?? 0;
  const episodesTotal = item.episodesTotal ?? existing?.episodes_total ?? null;
  const genresJson = JSON.stringify(item.genres ?? []);

  if (existing) {
    await db.runAsync(
      `UPDATE titles SET
        news_id = COALESCE(?, news_id),
        name = ?, poster_url = COALESCE(?, poster_url),
        genres_json = CASE WHEN ? = '[]' THEN genres_json ELSE ? END,
        episodes_current = ?, episodes_total = ?,
        status = CASE WHEN ? THEN status ELSE ? END,
        is_favorite = CASE WHEN ? THEN 1 ELSE is_favorite END,
        last_checked_at = ?
       WHERE id = ?`,
      [
        newsId,
        name,
        item.posterUrl,
        genresJson,
        genresJson,
        episodesCurrent,
        episodesTotal,
        favorite ? 1 : 0,
        status,
        favorite ? 1 : 0,
        new Date().toISOString(),
        existing.id,
      ],
    );
    return (await getTitleById(existing.id))!;
  }

  return insertTitle(db, {
    url: item.url,
    newsId,
    name,
    posterUrl: item.posterUrl,
    genresJson,
    episodesCurrent,
    episodesTotal,
    status,
    favorite,
  });
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    [key],
  );
  return row?.value ?? null;
}

const USERNAME_SETTING = 'anitube_username';

/** The AniTube nick saved in Акаунт, as typed (null before the first save). */
export function getUsername(): Promise<string | null> {
  return getSetting(USERNAME_SETTING);
}

export function saveUsername(nick: string): Promise<void> {
  return setSetting(USERNAME_SETTING, nick);
}

/** ISO time of the last scan that checked at least one title (null before the first). */
export async function getLastUpdateCheckAt(): Promise<string | null> {
  return getSetting('last_update_check_at');
}

export async function markFullCheck(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET last_full_check_at = ? WHERE id = ?', [
    new Date().toISOString(),
    id,
  ]);
}

export async function setTitleStatus(id: number, status: TitleStatus): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET status = ? WHERE id = ?', [status, id]);
}

export async function deleteTitle(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM history WHERE title_id = ?', [id]);
  await db.runAsync('DELETE FROM similar_cache WHERE from_title_id = ?', [id]);
  await db.runAsync('DELETE FROM titles WHERE id = ?', [id]);
}

export async function markTitleSeen(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'UPDATE titles SET has_unread = 0, last_seen_episodes = episodes_current WHERE id = ?',
    [id],
  );
}

/** What an update check read; omitted fields keep the stored value. */
export type EpisodeUpdate = {
  episodesCurrent: number;
  episodesTotal: number | null;
  newsId: string | null;
  name?: string;
  posterUrl?: string | null;
  genres?: string[];
};

export async function applyEpisodeUpdate(
  id: number,
  update: EpisodeUpdate,
): Promise<{ increased: boolean; title: TitleRow }> {
  const db = await getDb();
  const existing = await getTitleById(id);
  if (!existing) throw new Error('Title not found');

  const { episodesCurrent, newsId } = update;
  const nextCurrent =
    episodesCurrent === 0 && existing.episodes_current > 0
      ? existing.episodes_current
      : episodesCurrent;
  const nextTotal = update.episodesTotal ?? existing.episodes_total;
  const increased = nextCurrent > existing.episodes_current;
  const status = preserveStatusOnUpdate(nextCurrent, nextTotal, existing.status);
  const now = new Date().toISOString();
  const nextName =
    update.name === undefined || isPlaceholderTitle(update.name) ? existing.name : update.name;
  const posterUrl = update.posterUrl === undefined ? existing.poster_url : update.posterUrl;
  const genresJson = update.genres ? JSON.stringify(update.genres) : existing.genres_json;
  const unread = increased ? 1 : existing.has_unread;
  const lastNotified = increased ? nextCurrent : existing.last_notified_episodes;

  await db.runAsync(
    `UPDATE titles SET
      news_id = ?, name = ?, poster_url = ?, genres_json = ?,
      episodes_current = ?, episodes_total = ?, last_checked_at = ?,
      status = ?, has_unread = ?, last_notified_episodes = ?,
      last_episode_at = COALESCE(?, last_episode_at)
     WHERE id = ?`,
    [
      newsId,
      nextName,
      posterUrl,
      genresJson,
      nextCurrent,
      nextTotal,
      now,
      status,
      unread,
      lastNotified,
      increased ? now : null,
      id,
    ],
  );

  // Build the row locally instead of re-reading it.
  const title: TitleRow = {
    ...existing,
    news_id: newsId,
    name: nextName,
    poster_url: posterUrl,
    genres_json: genresJson,
    episodes_current: nextCurrent,
    episodes_total: nextTotal,
    last_checked_at: now,
    status,
    has_unread: unread,
    last_notified_episodes: lastNotified,
    last_episode_at: increased ? now : existing.last_episode_at,
  };
  return { increased, title };
}

export async function addHistory(
  titleId: number,
  event: HistoryEvent,
  note?: string,
): Promise<void> {
  const db = await getDb();
  const at = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO history (title_id, event, at, note) VALUES (?, ?, ?, ?)`,
    [titleId, event, at, note ?? null],
  );
  if (event === 'opened') {
    await db.runAsync('UPDATE titles SET last_opened_at = ? WHERE id = ?', [at, titleId]);
  }
}

export type HistoryListItem = HistoryRow & {
  name: string;
  poster_url: string | null;
  anitube_url: string;
};

export async function listHistory(limit = 100): Promise<HistoryListItem[]> {
  const db = await getDb();
  // One row per title: its latest open/watch event (one pass, not a subquery per row).
  return db.getAllAsync(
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
    [limit],
  );
}

export async function listSimilarCached(): Promise<SimilarRow[]> {
  const db = await getDb();
  return db.getAllAsync<SimilarRow>('SELECT * FROM similar_cache');
}

export async function getTrackedUrls(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ anitube_url: string }>('SELECT anitube_url FROM titles');
  return new Set(rows.map((r) => r.anitube_url));
}

export type TitleStatusCounts = {
  watching: number;
  completed: number;
  planned: number;
  favorites: number;
  /**
   * Changes whenever any title's status/favorite flag changes, not just the
   * per-status totals (moving one title watching→completed and another
   * completed→watching keeps the counts equal but must still bust caches).
   */
  signature: string;
};

/** One aggregate query instead of loading every list just to count it. */
export async function countTitlesByStatus(): Promise<TitleStatusCounts> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    watching: number | null;
    completed: number | null;
    planned: number | null;
    favorites: number | null;
    sig: number | null;
  }>(
    `SELECT
       SUM(status = 'watching') AS watching,
       SUM(status = 'completed') AS completed,
       SUM(status = 'planned') AS planned,
       SUM(is_favorite = 1) AS favorites,
       -- id × status code (not id + code) so swapping two titles' statuses changes the sum
       SUM(id * (unicode(status) * 16 + length(status) + is_favorite * 7919)) AS sig
     FROM titles`,
  );
  return {
    watching: row?.watching ?? 0,
    completed: row?.completed ?? 0,
    planned: row?.planned ?? 0,
    favorites: row?.favorites ?? 0,
    signature: String(row?.sig ?? 0),
  };
}

export async function hideRecommendation(
  url: string,
  name?: string | null,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO recommendation_hidden (anitube_url, name, hidden_at)
     VALUES (?, ?, ?)
     ON CONFLICT(anitube_url) DO UPDATE SET
       name = COALESCE(excluded.name, recommendation_hidden.name),
       hidden_at = excluded.hidden_at`,
    [url, name ?? null, new Date().toISOString()],
  );
}

export async function listHiddenRecommendationUrls(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ anitube_url: string }>(
    'SELECT anitube_url FROM recommendation_hidden',
  );
  return new Set(rows.map((r) => r.anitube_url));
}

export function parseGenres(row: Pick<TitleRow, 'genres_json'>): string[] {
  return parseJsonArray(row.genres_json);
}

// ---------------------------------------------------------------------------
// Episode progress, per-title mute

/**
 * Clamp to [0, episodes_current] so progress never runs ahead of what's out
 * (no upper clamp when the released count is unknown, i.e. 0).
 */
export async function setWatchedEpisode(id: number, episode: number): Promise<number> {
  const db = await getDb();
  const ep = Math.max(0, Math.round(episode));
  await db.runAsync(
    `UPDATE titles SET watched_episode =
       CASE WHEN episodes_current > 0 THEN MIN(?, episodes_current) ELSE ? END
     WHERE id = ?`,
    [ep, ep, id],
  );
  const row = await db.getFirstAsync<{ watched_episode: number }>(
    'SELECT watched_episode FROM titles WHERE id = ?',
    [id],
  );
  return row?.watched_episode ?? 0;
}

export async function setNotifyMuted(id: number, muted: boolean): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET notify_muted = ? WHERE id = ?', [muted ? 1 : 0, id]);
}

/**
 * "Continue watching": titles in the watching list with unwatched released
 * episodes, most recently opened first. Titles never opened in the app but
 * with progress or new episodes follow, newest-updated first.
 */
export async function listContinueWatching(sort?: ListSort): Promise<TitleRow[]> {
  const db = await getDb();
  const order =
    sort && sort !== 'new_first'
      ? orderByFor(sort)
      : 'last_opened_at IS NULL, last_opened_at DESC, has_unread DESC, last_checked_at DESC';
  return db.getAllAsync<TitleRow>(
    `SELECT * FROM titles
     WHERE status = 'watching'
       AND episodes_current > watched_episode
       AND (watched_episode > 0 OR last_opened_at IS NOT NULL OR has_unread = 1)
     ORDER BY ${order}`,
  );
}
