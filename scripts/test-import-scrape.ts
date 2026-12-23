import assert from 'node:assert/strict';
import { buildImportQueue, pageFromPath } from '../src/anitube/importScrape';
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
assert.deepEqual(queue.at(-1), {
  path: 'favorites',
  status: 'watching',
  label: 'Улюблені',
  favorite: true,
  page: 1,
});

console.log('ok: import scrape');
