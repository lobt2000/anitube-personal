import assert from 'node:assert/strict';
import { describeHttpError, describeNetworkError } from '../src/lib/webLoadError';

// Cloudflare rate limit (error 1015): say it is temporary and why
{
  const info = describeHttpError(429);
  assert.match(info.title, /обмежив/);
  assert.match(info.detail, /429/);
}

// Origin down / Cloudflare timeouts: the code is visible for diagnosis
for (const status of [500, 502, 503, 522, 524]) {
  const info = describeHttpError(status);
  assert.match(info.title, /не відповідає/);
  assert.match(info.title, new RegExp(`HTTP ${status}`));
}

// Other HTTP errors still carry the code
assert.match(describeHttpError(404).title, /HTTP 404/);

// Network errors keep Chromium's code (net::ERR_TIMED_OUT, …) so a screenshot tells us the cause
{
  const info = describeNetworkError('net::ERR_TIMED_OUT');
  assert.match(info.title, /зв’язку/);
  assert.match(info.detail, /net::ERR_TIMED_OUT/);
}
assert.ok(describeNetworkError(undefined).detail.length > 0);

console.log('ok: web load error');
