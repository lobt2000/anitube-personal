import assert from 'node:assert/strict';
import { createHold } from '../src/lib/hold';

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

function track(promise: Promise<void>) {
  const state = { done: false };
  void promise.then(() => {
    state.done = true;
  });
  return state;
}

// Free by default
{
  const hold = createHold();
  const state = track(hold.whenFree());
  await tick();
  assert.equal(state.done, true);
}

// Waits while held, resumes on release
{
  const hold = createHold();
  const release = hold.acquire();
  const state = track(hold.whenFree());
  await tick();
  assert.equal(state.done, false, 'waits while held');
  release();
  await tick();
  assert.equal(state.done, true, 'resumes on release');
}

// Waits for every holder; a repeated release does not free someone else's hold
{
  const hold = createHold();
  const first = hold.acquire();
  const second = hold.acquire();
  const state = track(hold.whenFree());
  first();
  first();
  await tick();
  assert.equal(state.done, false, 'second holder still holds');
  second();
  await tick();
  assert.equal(state.done, true);
}

console.log('ok: hold');
