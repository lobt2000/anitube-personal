import * as SQLite from 'expo-sqlite';
import { isPlaceholderTitle } from '../anitube/parser';
import type {
  HistoryEvent,
  HistoryRow,
  ParsedAnime,
  SimilarRow,
  TitleRow,
  TitleStatus,
} from './types';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let catalogSchemaReady = false;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('anitube_personal.db');
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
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
      `);
      // migrate older installs
      const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(titles)');
      if (!cols.some((c) => c.name === 'is_favorite')) {
        await db.execAsync('ALTER TABLE titles ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0');
      }
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS recommendation_hidden (
          anitube_url TEXT PRIMARY KEY NOT NULL,
          name TEXT,
          hidden_at TEXT NOT NULL
        );
      `);
      await db.runAsync(`UPDATE titles SET status = 'watching' WHERE status = 'ongoing'`);
      await db.runAsync(`UPDATE titles SET status = 'completed' WHERE status = 'finished'`);
      catalogSchemaReady = true;
      return db;
    })();
  }
  const db = await dbPromise;
  if (!catalogSchemaReady) {
    // Schema created in opener; flag for ensureCatalogSchema short-circuit.
    catalogSchemaReady = true;
  }
  return db;
}

function normalizeStatus(status?: TitleStatus | null): TitleStatus {
  if (status === 'ongoing') return 'watching';
  if (status === 'finished') return 'completed';
  return status ?? 'watching';
}

/** Keep imported list status; only auto-complete unfinished watching titles. */
function preserveStatusOnUpdate(
  current: number,
  total: number | null,
  previous?: TitleStatus,
): TitleStatus {
  const prev = normalizeStatus(previous);
  if (prev === 'dropped' || prev === 'planned' || prev === 'on_hold' || prev === 'completed') {
    return prev;
  }
  if (total != null && total > 0 && current >= total) return 'completed';
  return prev === 'watching' ? 'watching' : 'watching';
}

export async function upsertTitleFromParsed(parsed: ParsedAnime): Promise<TitleRow> {
  const db = await getDb();
  const now = new Date().toISOString();
  const existing = await db.getFirstAsync<TitleRow>(
    'SELECT * FROM titles WHERE anitube_url = ?',
    [parsed.url],
  );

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

  const result = await db.runAsync(
    `INSERT INTO titles (
      anitube_url, news_id, name, poster_url, genres_json,
      episodes_current, episodes_total, last_checked_at,
      last_notified_episodes, last_seen_episodes, status, is_favorite, has_unread, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    [
      parsed.url,
      parsed.newsId,
      parsed.name,
      parsed.posterUrl,
      genresJson,
      parsed.episodesCurrent,
      parsed.episodesTotal,
      now,
      parsed.episodesCurrent,
      parsed.episodesCurrent,
      status,
      now,
    ],
  );
  const id = Number(result.lastInsertRowId);
  await replaceSimilar(id, parsed.similar);
  return (await getTitleById(id))!;
}

async function replaceSimilar(
  titleId: number,
  similar: ParsedAnime['similar'],
): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM similar_cache WHERE from_title_id = ?', [titleId]);
  for (const item of similar) {
    await db.runAsync(
      `INSERT OR IGNORE INTO similar_cache (from_title_id, related_url, related_name, related_poster)
       VALUES (?, ?, ?, ?)`,
      [titleId, item.url, item.name, item.posterUrl],
    );
  }
}

export async function getTitleById(id: number): Promise<TitleRow | null> {
  const db = await getDb();
  return db.getFirstAsync<TitleRow>('SELECT * FROM titles WHERE id = ?', [id]);
}

export async function listTitles(
  status?: TitleStatus | 'all' | 'favorites',
): Promise<TitleRow[]> {
  const db = await getDb();
  if (!status || status === 'all') {
    return db.getAllAsync<TitleRow>(
      `SELECT * FROM titles ORDER BY has_unread DESC, datetime(last_checked_at) DESC, name ASC`,
    );
  }
  if (status === 'favorites') {
    return db.getAllAsync<TitleRow>(
      `SELECT * FROM titles WHERE is_favorite = 1 ORDER BY name ASC`,
    );
  }
  if (status === 'watching' || status === 'ongoing') {
    return db.getAllAsync<TitleRow>(
      `SELECT * FROM titles WHERE status IN ('watching','ongoing') ORDER BY has_unread DESC, name ASC`,
    );
  }
  if (status === 'completed' || status === 'finished') {
    return db.getAllAsync<TitleRow>(
      `SELECT * FROM titles WHERE status IN ('completed','finished') ORDER BY name ASC`,
    );
  }
  return db.getAllAsync<TitleRow>(
    `SELECT * FROM titles WHERE status = ? ORDER BY has_unread DESC, datetime(last_checked_at) DESC, name ASC`,
    [status],
  );
}

/** Replace stored "Озв+Суб" (and similar badges) with the catalog title. */
export async function healPlaceholderTitles(): Promise<number> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: number; name: string; anitube_url: string }>(
    'SELECT id, name, anitube_url FROM titles',
  );
  let fixed = 0;
  for (const row of rows) {
    if (!isPlaceholderTitle(row.name)) continue;
    const catalog = await db.getFirstAsync<{ name: string }>(
      'SELECT name FROM catalog WHERE anitube_url = ?',
      [row.anitube_url],
    );
    if (!catalog || isPlaceholderTitle(catalog.name)) continue;
    await db.runAsync('UPDATE titles SET name = ? WHERE id = ?', [catalog.name, row.id]);
    fixed += 1;
  }
  return fixed;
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
  const now = new Date().toISOString();
  const existing = await db.getFirstAsync<TitleRow>(
    'SELECT * FROM titles WHERE anitube_url = ?',
    [item.url],
  );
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
        now,
        existing.id,
      ],
    );
    return (await getTitleById(existing.id))!;
  }

  const result = await db.runAsync(
    `INSERT INTO titles (
      anitube_url, news_id, name, poster_url, genres_json,
      episodes_current, episodes_total, last_checked_at,
      last_notified_episodes, last_seen_episodes, status, is_favorite, has_unread, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [
      item.url,
      newsId,
      name,
      item.posterUrl,
      genresJson,
      episodesCurrent,
      episodesTotal,
      now,
      episodesCurrent,
      episodesCurrent,
      status,
      favorite ? 1 : 0,
      now,
    ],
  );
  return (await getTitleById(Number(result.lastInsertRowId)))!;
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
  const title = await getTitleById(id);
  if (!title) return;
  await db.runAsync(
    `UPDATE titles SET has_unread = 0, last_seen_episodes = ? WHERE id = ?`,
    [title.episodes_current, id],
  );
}

export async function applyEpisodeUpdate(
  id: number,
  episodesCurrent: number,
  episodesTotal: number | null,
  name: string,
  posterUrl: string | null,
  genres: string[],
  newsId: string | null,
): Promise<{ increased: boolean; title: TitleRow }> {
  const db = await getDb();
  const existing = await getTitleById(id);
  if (!existing) throw new Error('Title not found');

  const nextCurrent =
    episodesCurrent === 0 && existing.episodes_current > 0
      ? existing.episodes_current
      : episodesCurrent;
  const nextTotal = episodesTotal ?? existing.episodes_total;
  const increased = nextCurrent > existing.episodes_current;
  const status = preserveStatusOnUpdate(nextCurrent, nextTotal, existing.status);
  const now = new Date().toISOString();
  const nextName = isPlaceholderTitle(name) ? existing.name : name;

  await db.runAsync(
    `UPDATE titles SET
      news_id = ?, name = ?, poster_url = ?, genres_json = ?,
      episodes_current = ?, episodes_total = ?, last_checked_at = ?,
      status = ?, has_unread = CASE WHEN ? THEN 1 ELSE has_unread END
     WHERE id = ?`,
    [
      newsId,
      nextName,
      posterUrl,
      JSON.stringify(genres),
      nextCurrent,
      nextTotal,
      now,
      status,
      increased ? 1 : 0,
      id,
    ],
  );

  if (increased) {
    await db.runAsync('UPDATE titles SET last_notified_episodes = ? WHERE id = ?', [
      nextCurrent,
      id,
    ]);
  }

  return { increased, title: (await getTitleById(id))! };
}

export async function addHistory(
  titleId: number,
  event: HistoryEvent,
  note?: string,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO history (title_id, event, at, note) VALUES (?, ?, ?, ?)`,
    [titleId, event, new Date().toISOString(), note ?? null],
  );
}

export async function listHistory(limit = 100): Promise<Array<HistoryRow & { name: string; poster_url: string | null; anitube_url: string }>> {
  const db = await getDb();
  // One row per title: latest open/watch event only.
  return db.getAllAsync(
    `SELECT h.*, t.name, t.poster_url, t.anitube_url
     FROM history h
     JOIN titles t ON t.id = h.title_id
     WHERE h.id = (
       SELECT h2.id FROM history h2
       WHERE h2.title_id = h.title_id
       ORDER BY datetime(h2.at) DESC, h2.id DESC
       LIMIT 1
     )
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
  const titles = await listTitles('all');
  return new Set(titles.map((t) => t.anitube_url));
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

export async function unhideRecommendation(url: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM recommendation_hidden WHERE anitube_url = ?', [url]);
}

export function parseGenres(row: TitleRow): string[] {
  try {
    const parsed = JSON.parse(row.genres_json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}