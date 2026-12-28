import assert from 'node:assert/strict';
import { asLink } from '../src/lib/animeLink';
import { describeSiteError } from '../src/lib/errorMessage';

assert.equal(asLink(' https://anitube.in.ua/1-x.html '), 'https://anitube.in.ua/1-x.html');
assert.equal(asLink('anitube.in.ua/1-x.html'), 'https://anitube.in.ua/1-x.html');
assert.equal(asLink('Наруто'), null);
assert.equal(asLink('Fate/Zero'), null, 'a slash alone is not a link');
assert.equal(asLink('Re:Zero 2'), null);

assert.equal(describeSiteError('Failed to fetch'), 'немає зв’язку з AniTube');
assert.equal(describeSiteError('HTTP 429 for https://…'), 'AniTube заблокував запит (HTTP 429)');
assert.equal(describeSiteError('HTTP 404 for https://…'), 'сторінка недоступна (HTTP 404)');

console.log('ok: add input');
