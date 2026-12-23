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
