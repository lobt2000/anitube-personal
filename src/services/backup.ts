import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { getDb, withTransaction } from '../db/connection';
import { getUsername, saveUsername } from '../db/settings';
import { parseGenres } from '../db/titles';
import type { TitleRow } from '../db/types';
import { parseLabels } from '../lib/tracks';
import {
  BACKUP_APP,
  BACKUP_VERSION,
  backupFileName,
  parseBackup,
  type BackupFile,
} from './backupFormat';

async function buildBackup(): Promise<BackupFile> {
  const db = await getDb();
  const [titles, history, hidden, username] = await Promise.all([
    db.getAllAsync<TitleRow>('SELECT * FROM titles ORDER BY id'),
    db.getAllAsync<{ url: string; event: 'opened' | 'watched'; at: string; note: string | null }>(
      `SELECT t.anitube_url AS url, h.event, h.at, h.note
       FROM history h JOIN titles t ON t.id = h.title_id ORDER BY h.id`,
    ),
    db.getAllAsync<{ url: string; name: string | null; hiddenAt: string }>(
      'SELECT anitube_url AS url, name, hidden_at AS hiddenAt FROM recommendation_hidden',
    ),
    getUsername(),
  ]);

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    username,
    titles: titles.map((t) => ({
      url: t.anitube_url,
      name: t.name,
      posterUrl: t.poster_url,
      status: t.status,
      favorite: t.is_favorite === 1,
      episodesCurrent: t.episodes_current,
      episodesTotal: t.episodes_total,
      watchedEpisode: t.watched_episode ?? 0,
      notifyMuted: t.notify_muted === 1,
      genres: parseGenres(t),
      track: parseLabels(t.track_json),
      playEpisode: t.play_episode,
      playTime: t.play_time,
    })),
    history,
    hidden,
  };
}

/** Write the backup to the cache dir and open the system share sheet (Drive, Telegram, Files…). */
export async function exportBackup(): Promise<{ titles: number }> {
  const backup = await buildBackup();
  const dir = FileSystem.cacheDirectory;
  if (!dir) throw new Error('cacheDirectory unavailable');
  const uri = `${dir}${backupFileName()}`;
  await FileSystem.writeAsStringAsync(uri, JSON.stringify(backup, null, 1));
  if (!(await Sharing.isAvailableAsync())) throw new Error('Поширення недоступне на цьому пристрої');
  await Sharing.shareAsync(uri, {
    mimeType: 'application/json',
    dialogTitle: 'Зберегти резервну копію',
  });
  return { titles: backup.titles.length };
}

export type RestoreResult = { titles: number; history: number; hidden: number } | null;

/**
 * Pick a backup file and MERGE it into the current DB (never deletes):
 * list status / favorite / mute come from the backup, progress keeps the max.
 */
export async function importBackup(): Promise<RestoreResult> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
  });
  if (picked.canceled) return null;
  const text = await FileSystem.readAsStringAsync(picked.assets[0].uri);
  const backup = parseBackup(text);
  return restoreBackup(backup);
}

async function restoreBackup(backup: BackupFile): Promise<RestoreResult> {
  const now = new Date().toISOString();
  let history = 0;
  let hidden = 0;

  await withTransaction(async (tx) => {
    for (const t of backup.titles) {
      await tx.runAsync(
        `INSERT INTO titles (
           anitube_url, name, poster_url, genres_json, episodes_current, episodes_total,
           last_notified_episodes, last_seen_episodes, status, is_favorite, has_unread,
           created_at, watched_episode, notify_muted, track_json,
           play_episode, play_time
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(anitube_url) DO UPDATE SET
           status = excluded.status,
           is_favorite = excluded.is_favorite,
           notify_muted = excluded.notify_muted,
           watched_episode = MAX(titles.watched_episode, excluded.watched_episode),
           track_json = COALESCE(titles.track_json, excluded.track_json),
           play_time = CASE WHEN titles.play_episode = 0 THEN excluded.play_time ELSE titles.play_time END,
           play_episode = CASE WHEN titles.play_episode = 0 THEN excluded.play_episode ELSE titles.play_episode END,
           poster_url = COALESCE(titles.poster_url, excluded.poster_url),
           genres_json = CASE WHEN titles.genres_json = '[]' THEN excluded.genres_json ELSE titles.genres_json END`,
        [
          t.url,
          t.name,
          t.posterUrl,
          JSON.stringify(t.genres),
          t.episodesCurrent,
          t.episodesTotal,
          t.episodesCurrent,
          t.episodesCurrent,
          t.status,
          t.favorite ? 1 : 0,
          now,
          t.watchedEpisode,
          t.notifyMuted ? 1 : 0,
          t.track ? JSON.stringify(t.track) : null,
          t.playEpisode,
          t.playTime,
        ],
      );
    }

    for (const h of backup.history) {
      const r = await tx.runAsync(
        `INSERT INTO history (title_id, event, at, note)
         SELECT t.id, ?, ?, ? FROM titles t
         WHERE t.anitube_url = ?
           AND NOT EXISTS (SELECT 1 FROM history x WHERE x.title_id = t.id AND x.at = ?)`,
        [h.event, h.at, h.note, h.url, h.at],
      );
      history += r.changes;
    }
    // Keep last_opened_at in step with restored history.
    await tx.runAsync(
      `UPDATE titles SET last_opened_at = (
         SELECT MAX(at) FROM history h WHERE h.title_id = titles.id AND h.event = 'opened'
       ) WHERE last_opened_at IS NULL`,
    );

    for (const h of backup.hidden) {
      const r = await tx.runAsync(
        `INSERT OR IGNORE INTO recommendation_hidden (anitube_url, name, hidden_at) VALUES (?, ?, ?)`,
        [h.url, h.name, h.hiddenAt],
      );
      hidden += r.changes;
    }
  });

  if (backup.username && !(await getUsername())) {
    await saveUsername(backup.username);
  }
  return { titles: backup.titles.length, history, hidden };
}
