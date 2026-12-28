import assert from 'node:assert/strict';
import { canFinish, clock, leftOffLabel, progressLabel } from '../src/lib/progress';

const t = { watched_episode: 12, episodes_total: 12, status: 'watching' as const };
assert.equal(canFinish(t), true);
assert.equal(canFinish({ ...t, watched_episode: 11 }), false);
assert.equal(canFinish({ ...t, status: 'completed' }), false, 'already there');
assert.equal(canFinish({ ...t, episodes_total: null }), false, 'unknown total');
assert.equal(canFinish({ ...t, watched_episode: 0, episodes_total: 0 }), false);

const p = { watched_episode: 4, episodes_current: 7, episodes_total: 12 };
assert.equal(progressLabel(p), 'серія 4 з 12');
assert.equal(progressLabel({ ...p, episodes_total: null }), 'серія 4 з 7');
assert.equal(progressLabel({ ...p, watched_episode: 0 }), 'серій: 7 з 12');
assert.equal(progressLabel({ ...p, watched_episode: 0, episodes_total: null }), 'серій: 7');

// Where the video was left, until that episode counts as watched
const left = { ...p, play_episode: 5, play_time: 760 };
assert.equal(leftOffLabel(left), 'серія 5 · 12:40');
assert.equal(leftOffLabel({ ...left, watched_episode: 5 }), 'серія 5 з 12');
assert.equal(leftOffLabel({ ...left, play_episode: 0, play_time: 0 }), 'серія 4 з 12');
assert.equal(clock(65), '1:05');
assert.equal(clock(3750), '1:02:30');
assert.equal(clock(-3), '0:00');

console.log('ok: progress');
