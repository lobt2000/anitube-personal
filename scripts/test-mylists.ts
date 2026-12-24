import assert from 'node:assert/strict';
import { parseMyListsPayload } from '../src/anitube/lists';
import { parseMyListResponse, siteStatusId } from '../src/anitube/myLists';
import type { TitleStatus } from '../src/db/types';

// Same codes the site uses in its own MyLists payload ("6085/2|…")
const statuses: TitleStatus[] = ['planned', 'watching', 'completed', 'on_hold', 'dropped'];
for (const status of statuses) {
  const [item] = parseMyListsPayload(`6085/${siteStatusId(status)}`);
  assert.equal(item.status, status, `round trip for ${status}`);
}
assert.equal(siteStatusId('ongoing'), siteStatusId('watching'), 'legacy ongoing = watching');
assert.equal(siteStatusId('finished'), siteStatusId('completed'), 'legacy finished = completed');

// Replies from POST /mylists/
assert.deepEqual(parseMyListResponse('{"success":true}'), { ok: true });
assert.deepEqual(
  parseMyListResponse('{"success":false,"message":"Помилка: ви не авторизовані"}'),
  { ok: false, reason: 'auth', message: 'Помилка: ви не авторизовані' },
);
assert.deepEqual(parseMyListResponse('{"success":false,"message":"Щось не так"}'), {
  ok: false,
  reason: 'rejected',
  message: 'Щось не так',
});
// Not JSON (e.g. a Cloudflare page): not the site's answer, so retry later
assert.throws(() => parseMyListResponse('<html>Just a moment…</html>'), /unexpected reply/i);

console.log('ok: mylists');
