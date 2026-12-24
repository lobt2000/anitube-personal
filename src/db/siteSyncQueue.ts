import type { MyListResult } from '../anitube/myLists';
import { errorMessage } from '../lib/errorMessage';

/**
 * List changes made in the app that still have to reach the user's AniTube lists.
 * One row per title: a newer change replaces the queued one.
 */
export const SITE_SYNC_DDL = `
  CREATE TABLE IF NOT EXISTS site_sync_queue (
    news_id TEXT PRIMARY KEY NOT NULL,
    status_id TEXT NOT NULL,
    name TEXT,
    queued_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
  );
`;

/** A title the site keeps refusing (not logged-out, not offline) is dropped after this. */
export const MAX_REJECTIONS = 5;

type Param = string | number | null;

/** What the queue needs from a database: expo-sqlite in the app, node:sqlite in tests. */
export type SyncDb = {
  execAsync(sql: string): Promise<unknown>;
  runAsync(sql: string, params: Param[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: Param[]): Promise<T[]>;
};

type QueueRow = {
  news_id: string;
  status_id: string;
  queued_at: string;
  attempts: number;
};

export type FlushOutcome = {
  sent: number;
  pending: number;
  /** Why the flush stopped early: logged out of AniTube, or no connection / rate limit. */
  stoppedBy: 'auth' | 'network' | null;
  lastError: string | null;
};

export async function enqueueSiteStatus(
  db: SyncDb,
  item: { newsId: string; statusId: string; name: string },
  now = new Date().toISOString(),
): Promise<void> {
  await db.runAsync(
    `INSERT INTO site_sync_queue (news_id, status_id, name, queued_at, attempts, last_error)
     VALUES (?, ?, ?, ?, 0, NULL)
     ON CONFLICT(news_id) DO UPDATE SET
       status_id = excluded.status_id, name = excluded.name,
       queued_at = excluded.queued_at, attempts = 0, last_error = NULL`,
    [item.newsId, item.statusId, item.name, now],
  );
}

export async function countSiteQueue(db: SyncDb): Promise<number> {
  const [row] = await db.getAllAsync<{ n: number }>('SELECT COUNT(*) AS n FROM site_sync_queue', []);
  return row?.n ?? 0;
}

export async function lastSiteQueueError(db: SyncDb): Promise<string | null> {
  const [row] = await db.getAllAsync<{ last_error: string }>(
    `SELECT last_error FROM site_sync_queue WHERE last_error IS NOT NULL
     ORDER BY queued_at DESC LIMIT 1`,
    [],
  );
  return row?.last_error ?? null;
}

/**
 * Send queued changes oldest first. A row is only removed if it was not changed
 * again while its request was in flight (same `queued_at`).
 */
export async function flushSiteQueue(
  db: SyncDb,
  post: (newsId: string, statusId: string) => Promise<MyListResult>,
): Promise<FlushOutcome> {
  const rows = await db.getAllAsync<QueueRow>(
    'SELECT news_id, status_id, queued_at, attempts FROM site_sync_queue ORDER BY queued_at',
    [],
  );
  let sent = 0;
  let stoppedBy: FlushOutcome['stoppedBy'] = null;
  let lastError: string | null = null;

  const noteError = (row: QueueRow, message: string) =>
    db.runAsync('UPDATE site_sync_queue SET last_error = ? WHERE news_id = ? AND queued_at = ?', [
      message,
      row.news_id,
      row.queued_at,
    ]);

  for (const row of rows) {
    let result: MyListResult;
    try {
      result = await post(row.news_id, row.status_id);
    } catch (error) {
      lastError = errorMessage(error);
      await noteError(row, lastError);
      stoppedBy = 'network';
      break;
    }

    if (result.ok) {
      await db.runAsync('DELETE FROM site_sync_queue WHERE news_id = ? AND queued_at = ?', [
        row.news_id,
        row.queued_at,
      ]);
      sent += 1;
      continue;
    }

    lastError = result.message;
    if (result.reason === 'auth') {
      await noteError(row, result.message);
      stoppedBy = 'auth';
      break;
    }

    const attempts = row.attempts + 1;
    if (attempts >= MAX_REJECTIONS) {
      await db.runAsync('DELETE FROM site_sync_queue WHERE news_id = ? AND queued_at = ?', [
        row.news_id,
        row.queued_at,
      ]);
    } else {
      await db.runAsync(
        `UPDATE site_sync_queue SET attempts = ?, last_error = ?
         WHERE news_id = ? AND queued_at = ?`,
        [attempts, result.message, row.news_id, row.queued_at],
      );
    }
  }

  return { sent, pending: await countSiteQueue(db), stoppedBy, lastError };
}
