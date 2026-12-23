import assert from 'node:assert/strict';
import { createPendingDeletes } from '../src/lib/pendingDeletes';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Scheduled id commits once after the delay and is no longer pending.
{
  const committed: number[] = [];
  const pd = createPendingDeletes(async (id) => { committed.push(id); }, 20);
  pd.schedule(1);
  assert.equal(pd.isPending(1), true);
  await sleep(60);
  assert.deepEqual(committed, [1]);
  assert.equal(pd.isPending(1), false);
}

// cancel before the delay prevents commit; unknown id returns false.
{
  const committed: number[] = [];
  const pd = createPendingDeletes(async (id) => { committed.push(id); }, 20);
  pd.schedule(2);
  assert.equal(pd.cancel(2), true);
  assert.equal(pd.cancel(2), false);
  assert.equal(pd.cancel(99), false);
  assert.equal(pd.isPending(2), false);
  await sleep(60);
  assert.deepEqual(committed, []);
}

// flushAll commits every pending id now, once, and nothing commits again later.
{
  const committed: number[] = [];
  const pd = createPendingDeletes(async (id) => { committed.push(id); }, 20);
  pd.schedule(3);
  pd.schedule(4);
  await pd.flushAll();
  assert.deepEqual([...committed].sort(), [3, 4]);
  assert.equal(pd.isPending(3), false);
  await sleep(60);
  assert.deepEqual([...committed].sort(), [3, 4]);
}

// A rejecting commit during flushAll: other ids still commit, flushAll resolves, nothing re-commits.
{
  const committed: number[] = [];
  const pd = createPendingDeletes(async (id) => {
    if (id === 5) throw new Error('boom');
    committed.push(id);
  }, 20);
  pd.schedule(5);
  pd.schedule(6);
  await pd.flushAll();
  assert.deepEqual(committed, [6]);
  assert.equal(pd.isPending(5), false);
  await sleep(60);
  assert.deepEqual(committed, [6]);
}

// A rejecting commit fired by the timer must not become an unhandled rejection.
{
  let unhandled: unknown = null;
  const onUnhandled = (reason: unknown) => { unhandled = reason; };
  process.on('unhandledRejection', onUnhandled);
  try {
    const pd = createPendingDeletes(async () => { throw new Error('timer boom'); }, 20);
    pd.schedule(7);
    await sleep(60);
    assert.equal(pd.isPending(7), false);
    assert.equal(unhandled, null, 'timer commit rejection must be handled');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
}
