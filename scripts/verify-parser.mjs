import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Lightweight mirror of parser regexes for a Node smoke check without TS transpile.
const SITE_ORIGIN = 'https://anitube.in.ua';

function decodeEntities(input) {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function stripTags(input) {
  return decodeEntities(input.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function matchFirst(html, re) {
  const m = html.match(re);
  return m?.[1] ?? null;
}

const htmlPath = process.argv[2] || path.join(process.env.TEMP || '/tmp', 'anitube-page.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const ogTitle = matchFirst(html, /property="og:title"\s+content="([^"]+)"/i);
const h2Title = matchFirst(html, /<h2[^>]*>\s*([\s\S]*?)<ul class="reset moder">/i);
const name = (h2Title ? stripTags(h2Title) : decodeEntities(ogTitle || '')).replace(/\s*українською онлайн\s*$/i, '').trim();
const episodes = matchFirst(html, /<strong>\s*Серій:\s*<\/strong>\s*([^<\n]+)/i);
const similarSection = matchFirst(html, /СХОЖЕ[\s\S]*?АНІМЕ[\s\S]*?<ul class="portfolio_items">([\s\S]*?)<\/ul>/i);
const similarCount = similarSection ? (similarSection.match(/<li>/g) || []).length : 0;

console.log(JSON.stringify({
  file: htmlPath,
  name,
  episodes: stripTags(episodes || ''),
  similarCount,
  ok: Boolean(name && episodes),
}, null, 2));

if (!name || !episodes) process.exit(1);