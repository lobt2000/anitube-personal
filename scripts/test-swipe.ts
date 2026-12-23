import assert from 'node:assert/strict';
import { canIncrement, canMarkSeen } from '../src/lib/swipe';

assert.equal(canIncrement({ watched_episode: 3, episodes_current: 5 }), true);
assert.equal(canIncrement({ watched_episode: 5, episodes_current: 5 }), false);
assert.equal(canIncrement({ watched_episode: 0, episodes_current: 0 }), false);

assert.equal(canMarkSeen({ has_unread: 1 }), true);
assert.equal(canMarkSeen({ has_unread: 0 }), false);
