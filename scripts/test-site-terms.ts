import assert from 'node:assert/strict';
import {
  MIN_BACKGROUND_INTERVAL_MS,
  MIN_REQUEST_GAP_MS,
  USER_AGENT,
  isBackgroundCheckDue,
} from '../src/anitube/constants';
import { walkCatalogPages } from '../src/services/catalogWalk';

// The terms AniTube's admins set for this app (README, «AniTube's terms»).
assert.equal(USER_AGENT, 'AniTubePersonal/1.0 (Android; +https://github.com/lobt2000/anitube-personal)');
assert.ok(MIN_REQUEST_GAP_MS >= 2000, 'at most one request per 2 seconds');
assert.ok(MIN_BACKGROUND_INTERVAL_MS >= 30 * 60_000, 'background check at most every 30 minutes');

// The OS interval is inexact, so the task itself also checks the time of the last run.
{
  const now = Date.parse('2026-12-24T12:00:00Z');
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  assert.equal(isBackgroundCheckDue(null, now), true, 'first run');
  assert.equal(isBackgroundCheckDue(ago(29), now), false);
  assert.equal(isBackgroundCheckDue(ago(30), now), true);
  assert.equal(isBackgroundCheckDue('not a date', now), true);
  assert.equal(isBackgroundCheckDue(ago(-600), now), true, 'clock moved back');
}

type Stats = { inserted: number; changed: number; unchanged: number };

function site(stats: (page: number) => Stats) {
  const fetched: number[] = [];
  return {
    fetched,
    fetchPage: async (page: number) => {
      fetched.push(page);
      return { entries: [page], maxPage: 350 };
    },
    save: async ([page]: number[]) => stats(page),
  };
}

// An empty catalog must not turn into a crawl of all 350 pages: it stops at the cap.
{
  const s = site(() => ({ inserted: 10, changed: 0, unchanged: 0 }));
  const result = await walkCatalogPages({ ...s, maxPages: 8 });
  assert.deepEqual(s.fetched, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(result.maxPage, 350);
  assert.equal(result.inserted, 80);
}

// Stops after two pages in a row with nothing new.
{
  const s = site((page) => ({ inserted: page === 2 ? 1 : 0, changed: 0, unchanged: 9 }));
  const result = await walkCatalogPages({ ...s, maxPages: 40 });
  assert.deepEqual(s.fetched, [1, 2, 3, 4]);
  assert.equal(result.pagesFetched, 4);
}

console.log('ok: AniTube terms');
