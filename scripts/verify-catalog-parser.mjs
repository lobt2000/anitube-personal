import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sample =
  process.argv[2] ||
  path.join(process.env.TEMP || '/tmp', 'anitube-sample.html');

if (!fs.existsSync(sample)) {
  console.error('Missing sample HTML:', sample);
  process.exit(1);
}

// Reuse crawl-catalog by fetching page 1 into a temp and comparing counts via embedded parse
const html = fs.readFileSync(sample, 'utf8');
const articles = (html.match(/<article\b/gi) || []).length;
const maxPages = [...html.matchAll(/\/anime\/page\/(\d+)\//gi)].map((m) => Number(m[1]));
const maxPage = maxPages.length ? Math.max(...maxPages) : 1;
const translations = (html.match(/Переклад:/g) || []).length;
const upSeries = (html.match(/up-series/g) || []).length;

console.log(
  JSON.stringify(
    {
      sample,
      articles,
      maxPage,
      translationLines: translations,
      upSeries,
      ok: articles >= 8 && maxPage > 10 && upSeries >= 8,
    },
    null,
    2,
  ),
);

if (articles < 8 || maxPage < 10) process.exit(1);

// Parse via crawl script dry-run: first page only
const r = spawnSync(
  process.execPath,
  [path.join(__dirname, 'crawl-catalog.mjs'), '--max-page=1', '--delay=0'],
  { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' },
);
console.log(r.stdout);
if (r.status !== 0) {
  console.error(r.stderr);
  process.exit(r.status || 1);
}
