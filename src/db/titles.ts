import { isPlaceholderTitle } from '../anitube/parser';
import { parseJsonArray } from '../lib/json';
import type { ListFilter } from '../lib/listFilter';
import { orderByFor, sortByName, type ListSort } from '../lib/listSort';
import { getDb, withTransaction, type DbExecutor } from './connection';
import { CONTINUE_WHERE, FILTER_COUNTS_SQL } from './queries';
import type { ParsedAnime, SearchResult, SimilarRow, TitleRow, TitleStatus } from './types';

/**
 * The list a title added without a pick starts in: a series with every episode out
 * lands in «Переглянуто». Only for new titles: an update check never moves a title
 * the user already filed (every episode out does not mean they watched it).
 */
function guessStatus(current: number, total: number | null): TitleStatus {
  return total != null && total > 0 && current >= total ? 'completed' : 'watching';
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
  const existing = await getTitleByUrl(db, parsed.url);
  // The same rules as in an update check: a new episode found here is NEW too.
  if (existing) return (await applyParsedPage(existing.id, parsed)).title;

  const title = await insertTitle(db, {
    url: parsed.url,
    newsId: parsed.newsId,
    name: parsed.name,
    posterUrl: parsed.posterUrl,
    genresJson: JSON.stringify(parsed.genres),
    episodesCurrent: parsed.episodesCurrent,
    episodesTotal: parsed.episodesTotal,
    status: guessStatus(parsed.episodesCurrent, parsed.episodesTotal),
    favorite: false,
  });
  await replaceSimilar(title.id, parsed.similar);
  // From here on a count of 0 means that nothing is out yet.
  await markFullCheck(title.id);
  return title;
}

/** Store everything the title's own page says. */
export async function applyParsedPage(
  id: number,
  parsed: ParsedAnime,
): Promise<{ increased: boolean; title: TitleRow }> {
  const outcome = await applyEpisodeUpdate(id, {
    episodesCurrent: parsed.episodesCurrent,
    episodesTotal: parsed.episodesTotal,
    newsId: parsed.newsId,
    name: parsed.name,
    posterUrl: parsed.posterUrl,
    genres: parsed.genres,
  });
  await replaceSimilar(id, parsed.similar);
  return outcome;
}

/**
 * Replace a title's cached «Схоже аніме» rows atomically (one transaction). The mobile
 * page has no such section, so an empty list says nothing: the stored rows stay.
 */
async function replaceSimilar(titleId: number, similar: ParsedAnime['similar']): Promise<void> {
  if (!similar.length) return;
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

/** The title with this address, when it is in the user's lists. */
export async function findTitleByUrl(url: string): Promise<TitleRow | null> {
  return getTitleByUrl(await getDb(), url);
}

export async function listTitles(
  status?: TitleStatus | 'all' | 'favorites',
  sort?: ListSort,
): Promise<TitleRow[]> {
  const db = await getDb();
  let where = '';
  let params: string[] = [];
  // 'new_first' is the default sort: then each list keeps its own built-in order.
  const custom = sort && sort !== 'new_first' ? sort : null;
  if (status === 'favorites') {
    where = 'WHERE is_favorite = 1';
  } else if (status && status !== 'all') {
    where = 'WHERE status = ?';
    params = [status];
  }
  const rows = await db.getAllAsync<TitleRow>(
    `SELECT * FROM titles ${where} ORDER BY ${orderByFor(custom ?? 'new_first')}`,
    params,
  );
  if (custom) return custom === 'name' ? sortByName(rows) : rows;
  if (status === 'watching') return sortByName(rows, { unreadFirst: true });
  return status === 'favorites' || status === 'completed' ? sortByName(rows) : rows;
}

export async function countTitles(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM titles');
  return row?.count ?? 0;
}

/** How many titles each list filter shows. */
export type FilterCounts = Partial<Record<ListFilter, number>> & { all: number };

export async function countTitlesByFilter(): Promise<FilterCounts> {
  const db = await getDb();
  return (await db.getFirstAsync<FilterCounts>(FILTER_COUNTS_SQL)) ?? { all: 0 };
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
  item: SearchResult,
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
  await withTransaction(async (tx) => {
    await tx.runAsync('DELETE FROM history WHERE title_id = ?', [id]);
    await tx.runAsync('DELETE FROM similar_cache WHERE from_title_id = ?', [id]);
    await tx.runAsync('DELETE FROM titles WHERE id = ?', [id]);
  });
}

export async function markTitleSeen(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'UPDATE titles SET has_unread = 0, last_seen_episodes = episodes_current WHERE id = ?',
    [id],
  );
}

/** What an update check read; omitted and empty fields keep the stored value. */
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

  const { episodesCurrent } = update;
  const newsId = update.newsId ?? existing.news_id;
  const nextCurrent =
    episodesCurrent === 0 && existing.episodes_current > 0
      ? existing.episodes_current
      : episodesCurrent;
  const nextTotal = update.episodesTotal ?? existing.episodes_total;
  // An imported title without a count: its page has not been read yet, so 0 is «unknown»
  // and the episodes found now are not new ones.
  const firstCount = existing.episodes_current === 0 && existing.last_full_check_at == null;
  const increased = nextCurrent > existing.episodes_current && !firstCount;
  const now = new Date().toISOString();
  const nextName =
    update.name === undefined || isPlaceholderTitle(update.name) ? existing.name : update.name;
  const posterUrl = update.posterUrl ?? existing.poster_url;
  const genresJson = update.genres?.length ? JSON.stringify(update.genres) : existing.genres_json;
  const unread = increased ? 1 : existing.has_unread;
  const lastNotified =
    increased || firstCount ? nextCurrent : existing.last_notified_episodes;
  const lastSeen = firstCount ? nextCurrent : existing.last_seen_episodes;

  await db.runAsync(
    `UPDATE titles SET
      news_id = ?, name = ?, poster_url = ?, genres_json = ?,
      episodes_current = ?, episodes_total = ?, last_checked_at = ?,
      has_unread = ?, last_notified_episodes = ?, last_seen_episodes = ?,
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
      unread,
      lastNotified,
      lastSeen,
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
    has_unread: unread,
    last_notified_episodes: lastNotified,
    last_seen_episodes: lastSeen,
    last_episode_at: increased ? now : existing.last_episode_at,
  };
  return { increased, title };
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

export function parseGenres(row: Pick<TitleRow, 'genres_json'>): string[] {
  return parseJsonArray(row.genres_json);
}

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

/** Remember where the video was left. */
export async function savePlayPosition(id: number, episode: number, time: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET play_episode = ?, play_time = ? WHERE id = ?', [
    episode,
    time,
    id,
  ]);
}

/** Remember the dub being watched; `episodes` is what it has now, so only later ones are news. */
export async function saveTrack(id: number, labels: string[], episodes: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET track_json = ?, dub_episodes = ? WHERE id = ?', [
    JSON.stringify(labels),
    episodes,
    id,
  ]);
}

/**
 * Store how many episodes the title's dub has. True when it grew since the last known
 * number; the title is NEW then. The first number after 0 (not known) is not news.
 */
export async function applyDubEpisodes(id: number, episodes: number): Promise<boolean> {
  const db = await getDb();
  const grown = await db.runAsync(
    `UPDATE titles SET dub_episodes = ?, has_unread = 1
     WHERE id = ? AND dub_episodes > 0 AND dub_episodes < ?`,
    [episodes, id, episodes],
  );
  if (grown.changes > 0) return true;
  await db.runAsync('UPDATE titles SET dub_episodes = ? WHERE id = ? AND dub_episodes = 0', [
    episodes,
    id,
  ]);
  return false;
}

/** The page no longer names the dub: stop looking for its episodes until it is watched again. */
export async function forgetDubEpisodes(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET dub_episodes = 0 WHERE id = ?', [id]);
}

export async function setFavorite(id: number, favorite: boolean): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE titles SET is_favorite = ? WHERE id = ?', [favorite ? 1 : 0, id]);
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
  const rows = await db.getAllAsync<TitleRow>(
    `SELECT * FROM titles
     WHERE ${CONTINUE_WHERE}
     ORDER BY ${order}`,
  );
  return sort === 'name' ? sortByName(rows) : rows;
}
