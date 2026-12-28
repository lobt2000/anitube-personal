import assert from 'node:assert/strict';
import type { SearchResult, TitleRow } from '../src/db/types';
import {
  collectListCards,
  planUpdateChecks,
  wronglyCompleted,
  type ListCard,
} from '../src/services/listCheck';

function card(id: string, current: number | null, total: number | null = null): SearchResult {
  return {
    url: `https://anitube.in.ua/${id}-slug.html`,
    name: `Title ${id}`,
    posterUrl: null,
    episodesCurrent: current,
    episodesTotal: total,
    genres: [],
  };
}

function row(id: number, newsId: string, lastFull: string | null = null): TitleRow {
  return {
    id,
    anitube_url: `https://anitube.in.ua/${newsId}-slug.html`,
    news_id: null,
    name: `Title ${newsId}`,
    poster_url: null,
    genres_json: '[]',
    episodes_current: 1,
    episodes_total: null,
    last_checked_at: null,
    last_notified_episodes: 0,
    last_seen_episodes: 0,
    status: 'watching',
    is_favorite: 0,
    has_unread: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    watched_episode: 0,
    notify_muted: 0,
    last_opened_at: null,
    last_episode_at: null,
    last_full_check_at: lastFull,
  };
}

// ── collectListCards ─────────────────────────────────────────────

// Follows pages while the site links a next one, keyed by news id
{
  const pages: Record<string, { items: SearchResult[]; hasNext: boolean }[]> = {
    watch: [
      { items: [card('1', 3, 12), card('2', 5)], hasNext: true },
      { items: [card('3', 7)], hasNext: false },
    ],
  };
  const calls: string[] = [];
  const cards = await collectListCards(async (path, page) => {
    calls.push(`${path}/${page}`);
    return pages[path][page - 1];
  }, ['watch']);
  assert.deepEqual(calls, ['watch/1', 'watch/2']);
  assert.deepEqual(cards.get('1'), { newsId: '1', path: 'watch', episodesCurrent: 3, episodesTotal: 12 });
  assert.equal(cards.size, 3);
}

// A page with nothing new (the site repeats the last page) ends the list
{
  const calls: string[] = [];
  const cards = await collectListCards(async (path, page) => {
    calls.push(`${path}/${page}`);
    return { items: [card('1', 3)], hasNext: true };
  }, ['watch']);
  assert.deepEqual(calls, ['watch/1', 'watch/2']);
  assert.equal(cards.size, 1);
}

// A list that fails (logged out, offline) is skipped; the others still count
{
  const cards = await collectListCards(async (path) => {
    if (path === 'watch') throw new Error('HTTP 404 for https://anitube.in.ua/mylists/x/watch/');
    return { items: [card('9', 2)], hasNext: false };
  }, ['watch', 'will']);
  assert.deepEqual([...cards.keys()], ['9']);
}

// Never walks past the page cap
{
  let n = 0;
  await collectListCards(
    async (_path, page) => {
      n += 1;
      return { items: [card(String(page), 1)], hasNext: true };
    },
    ['watch'],
    3,
  );
  assert.equal(n, 3);
}

// ── planUpdateChecks ─────────────────────────────────────────────

{
  const cards = new Map<string, ListCard>([
    ['1', { newsId: '1', path: 'watch', episodesCurrent: 4, episodesTotal: 12 }],
    ['2', { newsId: '2', path: 'watch', episodesCurrent: null, episodesTotal: null }],
    ['3', { newsId: '3', path: 'watch', episodesCurrent: 9, episodesTotal: null }],
    ['4', { newsId: '4', path: 'will', episodesCurrent: 2, episodesTotal: 2 }],
  ]);
  const titles = [
    row(10, '1', '2026-03-01T00:00:00.000Z'),
    row(20, '2'), // card without an episode count → full page
    row(30, '3', '2026-01-01T00:00:00.000Z'),
    row(40, '4', null), // never fully checked → refreshed first
    row(50, '5'), // not on any list page → full page
  ];

  const none = planUpdateChecks(titles, cards, 0);
  assert.deepEqual(none.fromList.map((x) => x.row.id), [10, 30, 40]);
  assert.deepEqual(none.fullFetch.map((x) => x.id), [20, 50]);
  assert.equal(none.fromList[0].card.episodesCurrent, 4);

  // Budget 2: the two oldest full checks (never, then January) move to full fetch, in scan order
  const two = planUpdateChecks(titles, cards, 2);
  assert.deepEqual(two.fromList.map((x) => x.row.id), [10]);
  assert.deepEqual(two.fullFetch.map((x) => x.id), [20, 30, 40, 50]);
}

// No list data at all: everything is a full fetch, as before
{
  const titles = [row(1, '1'), row(2, '2')];
  const plan = planUpdateChecks(titles, new Map(), 6);
  assert.deepEqual(plan.fromList, []);
  assert.deepEqual(plan.fullFetch.map((x) => x.id), [1, 2]);
}

// Titles whose dub is behind get their own page on top of the budget, oldest check first
{
  const card = (newsId: string): [string, ListCard] => [
    newsId,
    { newsId, path: 'watch', episodesCurrent: 8, episodesTotal: 12 },
  ];
  const cards = new Map(['1', '2', '3', '4', '5'].map(card));
  const dub = (id: number, newsId: string, episodes: number, checkedAt: string): TitleRow => ({
    ...row(id, newsId, checkedAt),
    track_json: '["ОЗВУЧЕННЯ","4UA"]',
    dub_episodes: episodes,
  });
  const titles = [
    dub(10, '1', 7, '2026-12-03'), // behind
    dub(20, '2', 8, '2026-12-01'), // has every episode out
    dub(30, '3', 0, '2026-12-01'), // not known how many it has
    dub(40, '4', 6, '2026-12-02'), // behind, checked longer ago
    row(50, '5', '2026-12-01'), // no dub chosen
  ];
  const ids = (budget: number) =>
    planUpdateChecks(titles, cards, 0, budget).fullFetch.map((x) => x.id);
  assert.deepEqual(ids(0), []);
  assert.deepEqual(ids(1), [40]);
  assert.deepEqual(ids(10), [10, 40]);
}

// ── wronglyCompleted ─────────────────────────────────────────────

// Up to 1.2.0 an update check moved a «Переглядаю» title to «Переглянуто» once every
// episode was out, without telling AniTube. Those are the titles still on the
// AniTube «Переглядаю» list with every episode out.
{
  const done = (id: number, newsId: string, current: number, total: number | null): TitleRow => ({
    ...row(id, newsId),
    status: 'completed',
    episodes_current: current,
    episodes_total: total,
  });
  const cards = new Map<string, ListCard>([
    ['1', { newsId: '1', path: 'watch', episodesCurrent: 12, episodesTotal: 12 }],
    ['2', { newsId: '2', path: 'watch', episodesCurrent: 5, episodesTotal: 12 }],
    ['3', { newsId: '3', path: 'will', episodesCurrent: 12, episodesTotal: 12 }],
    ['4', { newsId: '4', path: 'watch', episodesCurrent: 24, episodesTotal: 24 }],
    ['5', { newsId: '5', path: 'watch', episodesCurrent: 8, episodesTotal: null }],
    ['7', { newsId: '7', path: 'watch', episodesCurrent: 13, episodesTotal: 12 }],
  ]);
  const titles = [
    done(10, '1', 12, 12), // the bug: every episode out, still «Переглядаю» on AniTube
    done(20, '2', 5, 12), // not every episode out: the rule never moved it
    done(30, '3', 12, 12), // AniTube has it in «Заплановано», not «Переглядаю»
    { ...row(40, '4'), episodes_current: 24, episodes_total: 24 }, // already «Переглядаю»
    done(50, '5', 8, null), // total unknown: the rule never moved it
    done(60, '6', 12, 12), // on no AniTube list read here
    done(70, '7', 13, 12), // more out than announced still counts
  ];
  assert.deepEqual(
    wronglyCompleted(titles, cards, 'watch').map((t) => t.id),
    [10, 70],
  );
  assert.deepEqual(wronglyCompleted(titles, new Map(), 'watch'), []);
}

console.log('ok: list check');
