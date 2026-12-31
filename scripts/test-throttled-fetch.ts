import assert from 'node:assert/strict';
import { createThrottledFetcher, parseRetryAfterMs } from '../src/net/throttledFetch';

type Step = { status: number; headers?: Record<string, string> } | 'network-error' | 'hang';

function mockFetch(steps: Step[]) {
  let calls = 0;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const step = steps[Math.min(calls++, steps.length - 1)];
    if (step === 'network-error') throw new TypeError('Network request failed');
    if (step === 'hang') {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return new Response('ok', { status: step.status, headers: step.headers });
  }) as typeof fetch;
  return () => calls;
}

assert.equal(parseRetryAfterMs('2', 0), 2000);
assert.equal(parseRetryAfterMs('999', 0), 30_000, 'Retry-After is capped');
assert.equal(parseRetryAfterMs(null, 2), 4000, 'exponential fallback');

// 429 with Retry-After: 0 is retried, then succeeds
{
  const calls = mockFetch([{ status: 429, headers: { 'Retry-After': '0' } }, { status: 200 }]);
  const f = createThrottledFetcher({ minGapMs: 0 });
  const res = await f('https://x.test/a');
  assert.equal(res.status, 200);
  assert.equal(calls(), 2);
}

// Non-retryable status throws immediately with the HTTP code (UI parses "HTTP 404")
{
  const calls = mockFetch([{ status: 404 }]);
  const f = createThrottledFetcher({ minGapMs: 0 });
  await assert.rejects(f('https://x.test/b'), /^Error: HTTP 404 for/);
  assert.equal(calls(), 1);
}

// Network errors retry exactly once, then surface
{
  const calls = mockFetch(['network-error']);
  const f = createThrottledFetcher({ minGapMs: 0 });
  await assert.rejects(f('https://x.test/c'), /Network request failed/);
  assert.equal(calls(), 2);
}

// A hung request is aborted by the timeout instead of blocking forever
{
  mockFetch(['hang']);
  const f = createThrottledFetcher({ minGapMs: 0, timeoutMs: 50 });
  const started = Date.now();
  await assert.rejects(f('https://x.test/d'), /timeout after 50ms/);
  assert.ok(Date.now() - started < 2000);
}

// Requests are spaced by minGapMs even when fired concurrently
{
  const starts: number[] = [];
  globalThis.fetch = (async () => {
    starts.push(Date.now());
    return new Response('ok');
  }) as typeof fetch;
  const f = createThrottledFetcher({ minGapMs: 60 });
  await Promise.all([f('https://x.test/1'), f('https://x.test/2'), f('https://x.test/3')]);
  assert.ok(starts[1] - starts[0] >= 55 && starts[2] - starts[1] >= 55, `gaps: ${starts}`);
}

// An urgent request goes before the queued ones, and the gap still holds
{
  const order: string[] = [];
  const starts: number[] = [];
  globalThis.fetch = (async (url: string) => {
    order.push(url);
    starts.push(Date.now());
    return new Response('ok');
  }) as typeof fetch;
  const f = createThrottledFetcher({ minGapMs: 60 });
  const scan = [f('scan1'), f('scan2'), f('scan3')];
  await scan[0];
  await Promise.all([...scan, f('player', { urgent: true })]);
  assert.deepEqual(order, ['scan1', 'player', 'scan2', 'scan3']);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 55, `gaps: ${starts}`);
}

// waitBeforeRequest holds queued requests until it resolves (player open → scan pauses)
{
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('ok');
  }) as typeof fetch;
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const f = createThrottledFetcher({ minGapMs: 0, waitBeforeRequest: () => gate });
  const pending = f('https://x.test/gated');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, 0, 'no request while the gate is closed');
  open();
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(calls, 1);
}

// POST passes method, body and merged headers through (AniTube list changes)
{
  let seen: RequestInit | undefined;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    seen = init;
    return new Response('{"success":true}');
  }) as typeof fetch;
  const f = createThrottledFetcher({ minGapMs: 0, headers: { 'User-Agent': 'ua' } });
  await f('https://x.test/post', {
    method: 'POST',
    body: 'a=1',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(seen?.method, 'POST');
  assert.equal(seen?.body, 'a=1');
  assert.deepEqual(seen?.headers, {
    'User-Agent': 'ua',
    'Content-Type': 'application/x-www-form-urlencoded',
  });
}

console.log('ok: throttled fetch');

// The headers come, the body never: the request still ends.
{
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({ start() {} }));
  try {
    const hanging = createThrottledFetcher({ minGapMs: 0, timeoutMs: 30, maxRetries: 0 });
    await assert.rejects(hanging('https://x.test/'), /timeout after 30ms/);
  } finally {
    globalThis.fetch = real;
  }
}
