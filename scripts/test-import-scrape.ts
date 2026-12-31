import assert from 'node:assert/strict';
import {
  buildImportQueue,
  isTitleItem,
  notePageCount,
  pageFromPath,
  shouldContinue,
  type ScrapedPage,
} from '../src/anitube/importScrape';
import { LIST_DEFS } from '../src/anitube/lists';

assert.equal(pageFromPath('/user/x/page/3/'), 3);
assert.equal(pageFromPath(undefined, 2), 2);
assert.equal(pageFromPath('/user/x/'), 1);

assert.deepEqual(buildImportQueue(''), []);
assert.deepEqual(buildImportQueue('  @ '), []);

const queue = buildImportQueue('nick');
assert.equal(queue.length, LIST_DEFS.length + 1);
assert.deepEqual(
  queue.slice(0, -1).map((j) => j.path),
  LIST_DEFS.map((d) => d.path),
);
assert.equal(queue.at(-1)?.path, 'favorites');
assert.equal(queue.at(-1)?.status, 'watching');
assert.deepEqual(
  queue.filter((j) => j.favorite).map((j) => j.path),
  ['favorites'],
);

/** Page `page` of a list, `count` titles on it, after `seen` others. */
function decide(page: number, seen: number, count: number, extra: Partial<ScrapedPage> = {}) {
  const [job] = buildImportQueue('nick');
  job.page = page;
  const item = (n: number) => ({
    url: `u${n}`,
    name: `t${n}`,
    posterUrl: null,
    episodesCurrent: null,
    episodesTotal: null,
    genres: [],
  });
  const scraped: ScrapedPage = {
    type: 'page',
    items: Array.from({ length: count }, (_, i) => item(seen + i)),
    ...extra,
  };
  notePageCount(job, scraped);
  for (let i = 0; i < seen + count; i++) job.seenUrls.add(`u${i}`);
  return { more: shouldContinue(job, scraped, count), maxPage: job.maxPage };
}

// A full page, a «next» link, more pages or more titles than collected: there is more.
assert.deepEqual(decide(1, 0, 11), { more: true, maxPage: 2 });
assert.deepEqual(decide(1, 0, 3, { hasNext: true }), { more: true, maxPage: 2 });
assert.deepEqual(decide(2, 11, 3, { maxPage: 4 }), { more: true, maxPage: 4 });
assert.deepEqual(decide(1, 0, 5, { totalCount: 25 }), { more: true, maxPage: 3 });
// A short last page, everything collected, an empty page, the cap.
assert.deepEqual(decide(2, 11, 3), { more: false, maxPage: 1 });
assert.deepEqual(decide(2, 11, 11, { totalCount: 22 }), { more: false, maxPage: 3 });
assert.equal(decide(3, 22, 0, { hasNext: true }).more, false);
assert.equal(decide(120, 1300, 11, { hasNext: true }).more, false);

// The site repeats the last page for page numbers past the end.
{
  const [job] = buildImportQueue('nick');
  assert.equal(shouldContinue(job, { type: 'page', hasNext: true }, 0), false);
}

console.log('ok: import scrape');

// Only AniTube's titles are saved, whatever page was open.
const scrapedItem = (url: unknown, name: unknown = 'A') => isTitleItem({ url, name } as never);
assert.equal(scrapedItem('https://anitube.in.ua/1-a.html'), true);
assert.equal(scrapedItem('https://evil.example/1-a.html'), false);
assert.equal(scrapedItem('javascript:alert(1)'), false);
assert.equal(scrapedItem('https://anitube.in.ua/1-a.html', ''), false);
assert.equal(isTitleItem(null), false);
