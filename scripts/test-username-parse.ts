import assert from 'node:assert/strict';
import {
  extractUsernameFromHtml,
  listPageUrl,
  normalizeUsername,
  usernameFromUrl,
} from '../src/anitube/lists';

// Typed nicknames: any characters survive, only whitespace / leading @ are cleaned.
assert.equal(normalizeUsername('My_Nick'), 'My_Nick');
assert.equal(normalizeUsername('  @my.nick-2 '), 'my.nick-2');
assert.equal(normalizeUsername('Мій   нік'), 'Мій нік');
assert.equal(normalizeUsername('__x__'), '__x__');
assert.equal(normalizeUsername(''), '');

// Pasted URLs
assert.equal(normalizeUsername('https://anitube.in.ua/user/My_Nick/'), 'My_Nick');
assert.equal(normalizeUsername('anitube.in.ua/mylists/My%20Nick/watch/page/2/'), 'My Nick');
assert.equal(normalizeUsername('https://anitube.in.ua/user/%D0%9D%D1%96%D0%BA/'), 'Нік');

// DLE encodes spaces as "+", literal plus as %2B; malformed % must not throw.
assert.equal(usernameFromUrl('/user/My+Nick/'), 'My Nick');
assert.equal(usernameFromUrl('/user/a%2Bb/'), 'a+b');
assert.equal(usernameFromUrl('/user/100%/'), '100%');
assert.equal(usernameFromUrl('/user/1/'), null, 'numeric placeholder ignored');
assert.equal(usernameFromUrl('https://anitube.in.ua/123-naruto.html'), null);

// URL building encodes safely and round-trips
const url = listPageUrl(' @Мій_нік ', 'watch', 2);
assert.equal(url, 'https://anitube.in.ua/mylists/%D0%9C%D1%96%D0%B9_%D0%BD%D1%96%D0%BA/watch/page/2/');
assert.equal(usernameFromUrl(url), 'Мій_нік');

// HTML extraction prefers the login block over other /user/ links
const html = `
  <a href="/user/1/">x</a>
  <div class="log_links"><a href="https://anitube.in.ua/user/Real_User/">Профіль</a></div>
  <a href="/user/Commenter/">c</a>`;
assert.equal(extractUsernameFromHtml(html), 'Real_User');

console.log('ok: username parsing');
