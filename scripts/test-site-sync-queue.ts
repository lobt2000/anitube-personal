import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { MyListResult } from '../src/anitube/myLists';
import {
  MAX_REJECTIONS,
  SITE_SYNC_DDL,
  countSiteQueue,
  enqueueSiteStatus,
  flushSiteQueue,
  type SyncDb,
} from '../src/db/siteSyncQueue';

function openDb(): SyncDb {
  const db = new DatabaseSync(':memory:');
  db.exec(SITE_SYNC_DDL);
  return {
    execAsync: async (sql) => {
      db.exec(sql);
    },
    runAsync: async (sql, params = []) => {
      db.prepare(sql).run(...params);
    },
    getAllAsync: async <T,>(sql: string, params: (string | number | null)[] = []) =>
      db.prepare(sql).all(...params) as T[],
  };
}

type Call = [string, string];

function poster(results: (MyListResult | Error)[]) {
  const calls: Call[] = [];
  let i = 0;
  const post = async (newsId: string, statusId: string): Promise<MyListResult> => {
    calls.push([newsId, statusId]);
    const next = results[Math.min(i++, results.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  };
  return { post, calls };
}

// The latest change per title wins; it replaces the queued one
{
  const db = openDb();
  await enqueueSiteStatus(db, { newsId: '1', statusId: '2', name: 'A' });
  await enqueueSiteStatus(db, { newsId: '1', statusId: '3', name: 'A' });
  assert.equal(await countSiteQueue(db), 1);
  const { post, calls } = poster([{ ok: true }]);
  const outcome = await flushSiteQueue(db, post);
  assert.deepEqual(calls, [['1', '3']]);
  assert.deepEqual(outcome, { sent: 1, pending: 0, stoppedBy: null, lastError: null });
}

// Logged out: stop at once, keep everything for later
{
  const db = openDb();
  await enqueueSiteStatus(db, { newsId: '1', statusId: '2', name: 'A' }, '2026-01-01T00:00:00.000Z');
  await enqueueSiteStatus(db, { newsId: '2', statusId: '2', name: 'B' }, '2026-01-01T00:00:01.000Z');
  const { post, calls } = poster([
    { ok: false, reason: 'auth', message: 'Помилка: ви не авторизовані' },
  ]);
  const outcome = await flushSiteQueue(db, post);
  assert.equal(calls.length, 1, 'second title not tried');
  assert.equal(outcome.stoppedBy, 'auth');
  assert.equal(outcome.pending, 2);
  assert.equal(outcome.lastError, 'Помилка: ви не авторизовані');
}

// Offline / rate-limited (the request throws): stop, keep, retry later
{
  const db = openDb();
  await enqueueSiteStatus(db, { newsId: '1', statusId: '2', name: 'A' });
  const { post } = poster([new Error('HTTP 429 for https://anitube.in.ua/mylists/')]);
  const outcome = await flushSiteQueue(db, post);
  assert.equal(outcome.stoppedBy, 'network');
  assert.equal(outcome.pending, 1);
  assert.match(outcome.lastError ?? '', /429/);
}

// The site refuses one title: go on with the rest; give up after MAX_REJECTIONS
{
  const db = openDb();
  await enqueueSiteStatus(db, { newsId: 'bad', statusId: '2', name: 'A' }, '2026-01-01T00:00:00.000Z');
  await enqueueSiteStatus(db, { newsId: 'good', statusId: '2', name: 'B' }, '2026-01-01T00:00:01.000Z');
  const post = async (newsId: string): Promise<MyListResult> =>
    newsId === 'bad' ? { ok: false, reason: 'rejected', message: 'no such news' } : { ok: true };
  const first = await flushSiteQueue(db, post);
  assert.equal(first.sent, 1);
  assert.equal(first.pending, 1, 'refused title stays for a retry');
  for (let i = 1; i < MAX_REJECTIONS; i++) await flushSiteQueue(db, post);
  assert.equal(await countSiteQueue(db), 0, 'dropped after repeated refusals');
}

// Changed again while the old value was being sent: the new value stays queued
{
  const db = openDb();
  await enqueueSiteStatus(db, { newsId: '1', statusId: '2', name: 'A' }, '2026-01-01T00:00:00.000Z');
  const post = async (): Promise<MyListResult> => {
    await enqueueSiteStatus(db, { newsId: '1', statusId: '4', name: 'A' }, '2026-01-01T00:00:05.000Z');
    return { ok: true };
  };
  const outcome = await flushSiteQueue(db, post);
  assert.equal(outcome.pending, 1);
  const { post: second, calls } = poster([{ ok: true }]);
  await flushSiteQueue(db, second);
  assert.deepEqual(calls, [['1', '4']]);
}

console.log('ok: site sync queue');
