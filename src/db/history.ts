import { getDb } from './connection';
import { HISTORY_SQL, RESTORE_HISTORY_SQL } from './queries';
import type { HistoryEvent, HistoryRow, TitleRow } from './types';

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

/** A title with the time it was last opened. */
export type HistoryListItem = TitleRow & { opened_at: string };

export async function listHistory(limit = 100): Promise<HistoryListItem[]> {
  const db = await getDb();
  return db.getAllAsync<HistoryListItem>(HISTORY_SQL, [limit]);
}

/** Take a title out of the history. Returns the removed rows, for restoreHistory. */
export async function removeFromHistory(titleId: number): Promise<HistoryRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<HistoryRow>('SELECT * FROM history WHERE title_id = ?', [
    titleId,
  ]);
  await db.runAsync('DELETE FROM history WHERE title_id = ?', [titleId]);
  return rows;
}

/** Undo removeFromHistory (one statement, so all the rows come back or none). */
export async function restoreHistory(rows: HistoryRow[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(RESTORE_HISTORY_SQL, [JSON.stringify(rows)]);
}
