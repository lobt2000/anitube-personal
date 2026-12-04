/**
 * Full AniTube /anime/ catalog crawl → data/catalog.jsonl + data/wiki/*
 * Usage: node scripts/crawl-catalog.mjs [--resume] [--delay=400] [--max-page=N]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const WIKI = path.join(DATA, 'wiki');
const CHECKPOINT = path.join(DATA, 'crawl-checkpoint.json');
const JSONL = path.join(DATA, 'catalog.jsonl');
const JSON_OUT = path.join(DATA, 'catalog.json');

const SITE = 'https://anitube.in.ua';
const UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

const args = process.argv.slice(2);
const resume = args.includes('--resume');
const delayMs = Number(args.find((a) => a.startsWith('--delay='))?.split('=')[1] ?? 450);
const maxPageArg = args.find((a) => a.startsWith('--max-page='))?.split('=')[1];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function decodeEntities(input) {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(input) {
  return decodeEntities(input.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function matchFirst(html, re) {
  const m = html.match(re);
  return m?.[1] ?? null;
}

function matchAll(html, re) {
  const out = [];
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const global = new RegExp(re.source, flags);
  let m;
  while ((m = global.exec(html)) !== null) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}

function absolutizeUrl(url, origin) {
  if (!url) return url;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('//')) return `https:${url}`;
  if (url.startsWith('/')) return `${origin}${url}`;
  return `${origin}/${url}`;
}

function newsIdFromUrl(url) {
  const m = url.match(/\/(\d+)-[^/]+\.html/);
  return m?.[1] ?? null;
}

function deriveCompletion(current, total) {
  if (total != null && total > 0 && current >= total) return 'complete';
  if (total != null && total > 0 && current < total) return 'ongoing';
  return 'unknown';
}

function parseLinkedList(block) {
  const linked = matchAll(block, /<a[^>]*>([^<]+)<\/a>/gi).map((g) =>
    decodeEntities(g.trim()),
  );
  if (linked.length) return [...new Set(linked.filter(Boolean))];
  return stripTags(block)
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
}

function parseSdLine(chunk, label) {
  const re = new RegExp(
    `<div class="sd-line[^"]*"[^>]*>\\s*<span[^>]*>\\s*${label}\\s*:\\s*</span>\\s*([\\s\\S]*?)</div>`,
    'i',
  );
  return matchFirst(chunk, re);
}

function parseEpisodes(html) {
  const upSeries = matchFirst(html, /<div class="up-series">\s*([^<]+)/i);
  if (upSeries) {
    const range = stripTags(upSeries).match(/(\d+)\s*з\s*(\d+)/i);
    if (range) return { current: Number(range[1]), total: Number(range[2]) };
    const single = stripTags(upSeries).match(/(\d+)/);
    if (single) return { current: Number(single[1]), total: null };
  }
  const block =
    matchFirst(html, /<strong>\s*Серій:\s*<\/strong>\s*([^<\n]+)/i) ??
    matchFirst(html, /<dt>\s*Серій:\s*<\/dt>\s*([^<\n]+)/i) ??
    '';
  const cleaned = stripTags(block);
  const range = cleaned.match(/(\d+)\s*з\s*(\d+)/i);
  if (range) return { current: Number(range[1]), total: Number(range[2]) };
  const single = cleaned.match(/(\d+)/);
  return { current: single ? Number(single[1]) : 0, total: null };
}

function parseCatalogCard(chunk, scrapedAt) {
  const href =
    matchFirst(chunk, /<a class="short-title"[^>]*href="([^"]+)"/i) ??
    matchFirst(chunk, /<h2[^>]*>\s*<a href="([^"]+)"/i) ??
    matchFirst(chunk, /href="(https?:\/\/anitube\.in\.ua\/\d+-[^"]+\.html)"/i);
  if (!href || !/\/\d+-[^/]+\.html/i.test(href)) return null;

  const url = absolutizeUrl(href, SITE);
  const nameRaw =
    matchFirst(chunk, /<h2[^>]*>\s*([^<]+)/i) ??
    matchFirst(chunk, /<h2[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i);
  if (!nameRaw) return null;
  const name = decodeEntities(nameRaw.trim());
  if (!name) return null;

  const poster =
    matchFirst(chunk, /<img[^>]+data-src="([^"]+)"/i) ??
    matchFirst(chunk, /<img[^>]+class="[^"]*poster[^"]*"[^>]+src="([^"]+)"/i) ??
    matchFirst(chunk, /<img[^>]+src="([^"]+)"/i);

  const episodes = parseEpisodes(chunk);
  const shortCat = matchFirst(chunk, /<div class="short-cat">([^<]+)/i);
  const genreLine = parseSdLine(chunk, 'Жанр');
  const categories = shortCat
    ? shortCat.split(',').map((g) => decodeEntities(g.trim())).filter(Boolean)
    : genreLine
      ? parseLinkedList(genreLine)
      : [];

  const translationLine = parseSdLine(chunk, 'Переклад');
  const translations = translationLine ? parseLinkedList(translationLine) : [];
  const voiceLine = parseSdLine(chunk, 'Ролі озвучували');
  const voiceActors = voiceLine ? parseLinkedList(voiceLine) : [];
  const typeLine = parseSdLine(chunk, 'Тип');
  const descLine = parseSdLine(chunk, 'Опис');
  const dubSubLabel = matchFirst(
    chunk,
    /<div class="short-meta short-label[^"]*">\s*([^<]+?)\s*</i,
  );

  return {
    newsId: newsIdFromUrl(url),
    url,
    name,
    posterUrl: poster ? absolutizeUrl(poster, SITE) : null,
    year: null,
    episodesCurrent: episodes.current,
    episodesTotal: episodes.total,
    completion: deriveCompletion(episodes.current, episodes.total),
    categories: [...new Set(categories)],
    translations,
    voiceActors,
    rating: null,
    ratingCount: null,
    description: descLine ? stripTags(descLine).replace(/\.{2,}$/, '').trim() || null : null,
    ageRating: null,
    animeType: typeLine ? stripTags(typeLine) || null : null,
    dubSubLabel: dubSubLabel ? stripTags(dubSubLabel) || null : null,
    lastListNote: null,
    scrapedAt,
  };
}

function parseCatalogResults(html, scrapedAt) {
  const results = [];
  const seen = new Set();
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let article;
  while ((article = articleRe.exec(html)) !== null) {
    const entry = parseCatalogCard(article[1], scrapedAt);
    if (!entry || seen.has(entry.url)) continue;
    seen.add(entry.url);
    results.push(entry);
  }
  return results;
}

function parseMaxListPage(html) {
  const pages = [];
  const re = /\/anime\/page\/(\d+)\//gi;
  let m;
  while ((m = re.exec(html)) !== null) pages.push(Number(m[1]));
  return pages.length ? Math.max(...pages) : 1;
}

function animeListPageUrl(page) {
  return page <= 1 ? `${SITE}/anime/` : `${SITE}/anime/page/${page}/`;
}

function slugify(input) {
  return (
    input
      .trim()
      .toLowerCase()
      .replace(/['"`]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'other'
  );
}

function titleLine(e) {
  const eps =
    e.episodesTotal != null
      ? `${e.episodesCurrent}/${e.episodesTotal}`
      : String(e.episodesCurrent);
  const cats = e.categories.length ? e.categories.join(', ') : '—';
  const tr = e.translations.length ? e.translations.join(', ') : '—';
  return `- [${e.name}](${e.url}) · ${e.year ?? '?'} · ${eps} · ${e.completion} · ${cats} · переклад: ${tr}`;
}

function groupBy(entries, keyFn) {
  const map = new Map();
  for (const e of entries) {
    const keys = keyFn(e);
    const list = keys.length ? keys : ['(невідомо)'];
    for (const key of list) {
      const arr = map.get(key) ?? [];
      arr.push(e);
      map.set(key, arr);
    }
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  }
  return map;
}

function writeWiki(entries) {
  fs.mkdirSync(path.join(WIKI, 'by-category'), { recursive: true });
  fs.mkdirSync(path.join(WIKI, 'by-translation'), { recursive: true });
  fs.mkdirSync(path.join(WIKI, 'by-status'), { recursive: true });

  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  const byCategory = groupBy(sorted, (e) => e.categories);
  const byTranslation = groupBy(sorted, (e) => e.translations);
  const byStatus = groupBy(sorted, (e) => [e.completion]);
  const complete = sorted.filter((e) => e.completion === 'complete').length;
  const ongoing = sorted.filter((e) => e.completion === 'ongoing').length;
  const unknown = sorted.filter((e) => e.completion === 'unknown').length;

  const index = `# AniTube catalog wiki

Generated for LLM / recommendation context. Source: anitube.in.ua list pages.

## Stats

- Titles: **${sorted.length}**
- Complete: **${complete}**
- Ongoing: **${ongoing}**
- Unknown: **${unknown}**
- Categories: **${byCategory.size}**
- Translation teams: **${byTranslation.size}**

## How to use

1. User taste comes from app lists **Переглядаю** (watching) and **Переглянуто** (completed).
2. Prefer candidates sharing categories and translation teams with those lists.
3. Facet files under \`by-category/\`, \`by-translation/\`, \`by-status/\`.
4. Full dump: \`catalog.jsonl\`.

## Category index

${[...byCategory.keys()]
  .sort((a, b) => a.localeCompare(b, 'uk'))
  .map((k) => `- [${k}](by-category/${slugify(k)}.md) (${byCategory.get(k).length})`)
  .join('\n')}

## Translation index

${[...byTranslation.keys()]
  .sort((a, b) => a.localeCompare(b, 'uk'))
  .map((k) => `- [${k}](by-translation/${slugify(k)}.md) (${byTranslation.get(k).length})`)
  .join('\n')}
`;
  fs.writeFileSync(path.join(WIKI, '_index.md'), index, 'utf8');

  for (const [key, list] of byCategory) {
    fs.writeFileSync(
      path.join(WIKI, 'by-category', `${slugify(key)}.md`),
      `# Category: ${key}\n\nTitles: ${list.length}\n\n${list.map(titleLine).join('\n')}\n`,
      'utf8',
    );
  }
  for (const [key, list] of byTranslation) {
    fs.writeFileSync(
      path.join(WIKI, 'by-translation', `${slugify(key)}.md`),
      `# Translation: ${key}\n\nTitles: ${list.length}\n\n${list.map(titleLine).join('\n')}\n`,
      'utf8',
    );
  }
  for (const status of ['complete', 'ongoing', 'unknown']) {
    const list = byStatus.get(status) ?? [];
    fs.writeFileSync(
      path.join(WIKI, 'by-status', `${status}.md`),
      `# Status: ${status}\n\nTitles: ${list.length}\n\n${list.map(titleLine).join('\n')}\n`,
      'utf8',
    );
  }
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
    },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const byUrl = new Map();

  let startPage = 1;
  let siteMax = 1;
  if (resume && fs.existsSync(CHECKPOINT) && fs.existsSync(JSONL)) {
    const cp = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8'));
    startPage = (cp.nextPage ?? 1);
    siteMax = cp.siteMax ?? 1;
    for (const line of fs.readFileSync(JSONL, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        byUrl.set(e.url, e);
      } catch {
        /* skip */
      }
    }
    console.log(`Resume from page ${startPage}, ${byUrl.size} titles loaded`);
  }

  const firstHtml = await fetchText(animeListPageUrl(1));
  siteMax = Math.max(siteMax, parseMaxListPage(firstHtml));
  if (maxPageArg) siteMax = Math.min(siteMax, Number(maxPageArg));
  console.log(`Site max page: ${siteMax}`);

  const scrapedAt = new Date().toISOString();

  for (let page = startPage; page <= siteMax; page++) {
    const html = page === 1 && startPage === 1 ? firstHtml : await fetchText(animeListPageUrl(page));
    if (page === 1 && startPage === 1) {
      siteMax = Math.max(siteMax, parseMaxListPage(html));
      if (maxPageArg) siteMax = Math.min(siteMax, Number(maxPageArg));
    }
    const entries = parseCatalogResults(html, scrapedAt);
    for (const e of entries) byUrl.set(e.url, e);

    const lines = [...byUrl.values()].map((e) => JSON.stringify(e));
    fs.writeFileSync(JSONL, lines.join('\n') + '\n', 'utf8');
    fs.writeFileSync(
      CHECKPOINT,
      JSON.stringify({ nextPage: page + 1, siteMax, count: byUrl.size, at: scrapedAt }, null, 2),
      'utf8',
    );
    console.log(`Page ${page}/${siteMax} · +${entries.length} · total ${byUrl.size}`);
    if (page < siteMax) await sleep(delayMs);
  }

  const all = [...byUrl.values()].sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  fs.writeFileSync(JSONL, all.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(JSON_OUT, JSON.stringify(all), 'utf8');
  writeWiki(all);

  // Bundle for Expo asset import
  const assetsDir = path.join(ROOT, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.copyFileSync(JSONL, path.join(assetsDir, 'catalog.jsonl'));

  fs.writeFileSync(
    path.join(DATA, 'catalog-meta.json'),
    JSON.stringify(
      {
        version: scrapedAt,
        entryCount: all.length,
        maxPage: siteMax,
        generatedAt: scrapedAt,
      },
      null,
      2,
    ),
    'utf8',
  );

  if (fs.existsSync(CHECKPOINT)) fs.unlinkSync(CHECKPOINT);
  console.log(`Done. ${all.length} titles → data/catalog.jsonl + data/wiki/ + assets/catalog.jsonl`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
