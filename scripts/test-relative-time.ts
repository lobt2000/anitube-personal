import assert from 'node:assert/strict';
import { formatCheckedAgo } from '../src/lib/relativeTime';

const now = Date.parse('2026-12-23T12:00:00Z');
assert.equal(formatCheckedAgo(null, now), null);
assert.equal(formatCheckedAgo('2026-12-23T11:59:30Z', now), 'Перевірено щойно');
assert.equal(formatCheckedAgo('2026-12-23T11:48:00Z', now), 'Перевірено 12 хв тому');
assert.equal(formatCheckedAgo('2026-12-23T09:00:00Z', now), 'Перевірено 3 год тому');
assert.equal(formatCheckedAgo('2026-12-21T12:00:00Z', now), 'Перевірено 2 дн тому');
assert.equal(formatCheckedAgo('not a date', now), null);
assert.equal(formatCheckedAgo('2026-12-23T12:05:00Z', now), 'Перевірено щойно');
