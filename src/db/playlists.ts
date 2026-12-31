import type { PlaylistTrack } from '../anitube/playlist';
import { getDb } from './connection';

/**
 * Episode lists of the titles opened in the app's player, so the next time it opens
 * without waiting for AniTube.
 */

/** The latest ones are enough: a long series with many dubs takes a lot of room. */
const KEEP = 100;

export type SavedPlaylist = { tracks: PlaylistTrack[]; fetchedAt: number };

export async function getSavedPlaylist(newsId: string): Promise<SavedPlaylist | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ tracks_json: string; fetched_at: number }>(
    'SELECT tracks_json, fetched_at FROM playlists WHERE news_id = ?',
    [newsId],
  );
  return row ? { tracks: JSON.parse(row.tracks_json), fetchedAt: row.fetched_at } : null;
}

export async function savePlaylist(newsId: string, tracks: PlaylistTrack[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO playlists (news_id, tracks_json, fetched_at) VALUES (?, ?, ?)
     ON CONFLICT(news_id) DO UPDATE SET
       tracks_json = excluded.tracks_json, fetched_at = excluded.fetched_at`,
    [newsId, JSON.stringify(tracks), Date.now()],
  );
  await db.runAsync(
    `DELETE FROM playlists WHERE news_id NOT IN
       (SELECT news_id FROM playlists ORDER BY fetched_at DESC LIMIT ?)`,
    [KEEP],
  );
}
