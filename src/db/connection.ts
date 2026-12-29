import * as SQLite from 'expo-sqlite';
import { retryable } from '../lib/retryable';
import { applySchema } from './schema';

/** Anything that can run queries: the main connection or a transaction. */
export type DbExecutor = SQLite.SQLiteDatabase;

/** The one shared connection, opened and migrated on first use. */
export const getDb = retryable(async (): Promise<SQLite.SQLiteDatabase> => {
  const db = await SQLite.openDatabaseAsync('anitube_personal.db');
  // busy_timeout: wait (instead of failing with "database is locked")
  // while a bulk exclusive transaction holds the write lock.
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  await applySchema(db);
  return db;
});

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
