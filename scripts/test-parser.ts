import assert from 'node:assert/strict';
import { decodeEntities } from '../src/anitube/html';
import { normalizeAnimeUrl, parseAnimePage } from '../src/anitube/parser';
import { isExternalLink, isWebPage } from '../src/lib/webLinks';

/** A row of the mobile title page, the one the app's User-Agent gets. */
const row = (label: string, value: string) =>
  `<li class="vis"><span>${label}:</span><div class="anp-v">${value}</div></li>`;
const page = (genres: string) => `
  <title>Щаслива Зірка українською онлайн</title>
  <details><summary>Жанри</summary><ul><li><a href="/anime/war/">Війна</a></li></ul></details>
  <span data-episode="23 з 24"></span><h1>Щаслива Зірка</h1>
  <ul>${row('Рік', '<a href="/xfsearch/year/2007/">2007</a>')}${row('Серій', '23 з 24')}${genres}</ul>`;
const URL_A = 'https://anitube.in.ua/4311-schasliva-zrka.html';

// The page's own genres, not the menu's; one genre has the singular label.
{
  const link = (name: string) => `<a href="https://anitube.in.ua/anime/x/">${name}</a>`;
  const parsed = parseAnimePage(page(row('Жанри', `${link('Комедія')}, ${link('Школа')}`)), URL_A);
  assert.deepEqual(parsed.genres, ['Комедія', 'Школа']);
  assert.equal(parsed.name, 'Щаслива Зірка');
  assert.deepEqual([parsed.episodesCurrent, parsed.episodesTotal], [23, 24]);
  assert.deepEqual(parseAnimePage(page(row('Жанр', link('Драма'))), URL_A).genres, ['Драма']);
  assert.deepEqual(parseAnimePage(page(''), URL_A).genres, []);
}

// Only AniTube's own host, and over https.
assert.equal(normalizeAnimeUrl('http://anitube.in.ua/1-a.html#x'), 'https://anitube.in.ua/1-a.html');
assert.equal(normalizeAnimeUrl('/1-a.html'), 'https://anitube.in.ua/1-a.html');
for (const bad of [
  'https://evil-anitube.in.ua/1-a.html',
  'https://anitube.in.ua.evil.example/1-a.html',
  'https://anitube.in.ua@evil.example/1-a.html',
  'https://example.com/?anitube.in.ua',
]) {
  assert.throws(() => normalizeAnimeUrl(bad), /URL must be on/, bad);
}

assert.equal(decodeEntities('&amp;lt;b&amp;gt; &lt;i&gt; &#39;&#x27;'), '&lt;b&gt; <i> \'\'');
assert.equal(decodeEntities('&#128512;'), '😀');
assert.equal(decodeEntities('&#99999999;'), '&#99999999;', 'no such character');

// Links that start other apps never leave a WebView by themselves.
for (const url of ['intent://x#Intent;end', 'market://details?id=x', 'tel:1', 'javascript:alert(1)']) {
  assert.equal(isWebPage(url), false, url);
  assert.equal(isExternalLink(url), false, url);
}
assert.ok(isWebPage('https://ashdi.vip/vod/1') && isWebPage('about:blank'));
assert.equal(isExternalLink('http://ad.example/'), false);

console.log('ok: parser');
