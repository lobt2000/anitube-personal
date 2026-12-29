import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { buildPlayerShell, isSilentMessage, shellUrl } from '../src/anitube/playerShell';
import { parsePlaylist, parsePlaylistSource } from '../src/anitube/playlist';
import { newsIdFromUrl } from '../src/anitube/parser';
import { chooseStart } from '../src/lib/appPlayer';

// The page's own words about its list
const page = `<div id="cinema" class="playlists-ajax" data-xfname="playlist" data-news_id="6085"></div>
<script>dle_login_hash = 'cd9e13';</script>`;
assert.deepEqual(parsePlaylistSource(page), { newsId: '6085', field: 'playlist', hash: 'cd9e13' });
assert.equal(parsePlaylistSource('<div class="other"></div>'), null);
assert.equal(parsePlaylistSource(page.replace('dle_login_hash', 'x')), null);

const li = (id: string, label: string, file?: string) =>
  `<li ${file ? `data-file="${file}" ` : ''}data-id="${id}">${label}</li>`;
const response = (body: string) => JSON.stringify({ success: true, response: body });
const tracks = parsePlaylist(
  response(
    [
      li('0_0', 'СУБТИТРИ'),
      li('0_1', 'ОЗВУЧЕННЯ'),
      li('0_0_0', 'Перша'),
      li('0_1_0', 'Перша'),
      li('0_1_1', 'Друга &amp; Co'),
      li('0_0_0_0', 'ПЛЕЄР ASHDI'),
      li('0_1_0_0', 'ПЛЕЄР ASHDI'),
      li('0_1_0_1', 'ПЛЕЄР MOON'),
      li('0_1_1_0', 'ПЛЕЄР MOON'),
      li('0_0_0_0', '1 серія', 'https://ashdi.vip/vod/1'),
      li('0_1_0_0', '1 серія', 'https://ashdi.vip/vod/11?a=1&amp;b=2'),
      li('0_1_0_0', '2 серія', '//ashdi.vip/vod/12'),
      li('0_1_0_0', '3 серія', 'https://ashdi.vip/vod/13'),
      li('0_1_0_1', '1 серія', 'https://moonanime.net/iframe/a'),
      li('0_1_1_0', '1 серія', 'https://moonanime.net/iframe/b'),
      li('0_1_1_0', '2 серія', 'https://moonanime.net/iframe/c'),
    ].join(''),
  ),
);
assert.deepEqual(
  tracks.map((t) => [t.id, t.labels, t.embeddable, t.episodes.length]),
  [
    ['0_0_0_0', ['СУБТИТРИ', 'Перша', 'ПЛЕЄР ASHDI'], true, 1],
    ['0_1_0_0', ['ОЗВУЧЕННЯ', 'Перша', 'ПЛЕЄР ASHDI'], true, 3],
    ['0_1_0_1', ['ОЗВУЧЕННЯ', 'Перша', 'ПЛЕЄР MOON'], false, 1],
    ['0_1_1_0', ['ОЗВУЧЕННЯ', 'Друга & Co', 'ПЛЕЄР MOON'], false, 2],
  ],
);
assert.deepEqual(tracks[1].episodes[0], {
  n: 1,
  label: '1 серія',
  url: 'https://ashdi.vip/vod/11?a=1&b=2',
});
assert.equal(tracks[1].episodes[1].url, 'https://ashdi.vip/vod/12');

// A film without tabs; players the app does not know, or not over https, stay on the site
const one = (url: string) => parsePlaylist(response(li('0_0', 'Фільм', url)))[0];
assert.deepEqual(one('https://tortuga.tw/vod/5'), {
  id: '0_0',
  labels: [],
  embeddable: true,
  episodes: [{ n: 0, label: 'Фільм', url: 'https://tortuga.tw/vod/5' }],
});
assert.equal(one('https://fenixplay.xyz/vod/a').embeddable, true);
assert.equal(one('http://ashdi.vip/vod/5').embeddable, false);
assert.equal(one('https://ashdi.vip.example.com/vod/5').embeddable, false);
assert.equal(one('javascript:alert(1)').embeddable, false);

assert.deepEqual(parsePlaylist('{"success":false,"message":"Помилка 200"}'), []);
assert.deepEqual(parsePlaylist('<html>'), []);
assert.deepEqual(parsePlaylist('null'), []);

// ---- What to open ----

const dub = (team: string, player: string) => ['ОЗВУЧЕННЯ', team, `ПЛЕЄР ${player}`];
const none = { labels: null, own: false, watched: 0, playEpisode: 0, playTime: 0 };
const app = (id: string, index: number, resumeAt = 0) => ({
  on: 'app',
  start: { id, index, resumeAt },
});
assert.equal(chooseStart([], none), null);
assert.deepEqual(chooseStart(tracks, none), app('0_0_0_0', 0));
const first = { ...none, labels: dub('Перша', 'ASHDI') };
assert.deepEqual(chooseStart(tracks, { ...first, watched: 1 }), app('0_1_0_0', 1));
// Left in the middle: from there
assert.deepEqual(
  chooseStart(tracks, { ...first, watched: 1, playEpisode: 2, playTime: 760 }),
  app('0_1_0_0', 1, 760),
);
// Left after the 85% mark: the next one
assert.deepEqual(
  chooseStart(tracks, { ...first, watched: 2, playEpisode: 2, playTime: 1400 }),
  app('0_1_0_0', 2),
);
// The episode is not in this dub: its last one, from the beginning
assert.deepEqual(
  chooseStart(tracks, { ...first, watched: 4, playEpisode: 5, playTime: 300 }),
  app('0_1_0_0', 2),
);
// Moon: the same team's other player, else AniTube's page for the dub this title is watched in
assert.deepEqual(chooseStart(tracks, { ...none, labels: dub('Перша', 'MOON') }), app('0_1_0_0', 0));
const second = { ...none, labels: dub('Друга & Co', 'MOON') };
assert.deepEqual(chooseStart(tracks, { ...second, own: true, watched: 1 }), {
  on: 'site',
  start: { id: '0_1_1_0', index: 1 },
});
// Only usual in other titles: the app's player was chosen, so another dub plays here
assert.deepEqual(chooseStart(tracks, second), app('0_1_0_0', 0));
// The usual team is not on this title at all: a stranger's Moon dub is no reason to leave
const moonFirst = [tracks[0], tracks[3], tracks[1]];
for (const own of [false, true]) {
  const absent = { ...none, own, labels: dub('Третя', 'MOON') };
  assert.deepEqual(chooseStart(moonFirst, absent), app('0_1_0_0', 0));
}
// Subtitles never replace a dub
assert.deepEqual(chooseStart([tracks[0], tracks[3]], second), {
  on: 'site',
  start: { id: '0_1_1_0', index: 0 },
});
assert.deepEqual(chooseStart(tracks.slice(2), none), {
  on: 'site',
  start: { id: '0_1_0_1', index: 0 },
});

// ---- The page ----

assert.equal(newsIdFromUrl(shellUrl('6085')), '6085');
const evil = parsePlaylist(
  response(li('0_0', '1 серія &lt;/script&gt;&lt;img src=x&gt;', 'https://ashdi.vip/vod/1')),
);
const html = buildPlayerShell([...evil, ...tracks], { id: '0_0', index: 0, resumeAt: 12 }, 1);
assert.equal(html.match(/<\/script>/g)?.length, 1, 'a label can not end the script');
assert.ok(!html.includes('<img'));
assert.ok(!html.includes('moonanime'), 'only what plays here');
assert.ok(!html.includes('anitube.in.ua'), 'the app does not pass for AniTube');
new Script(html.match(/<script>([\s\S]*)<\/script>/)![1]);

assert.equal(isSilentMessage('{"type":"silent"}'), true);
assert.equal(isSilentMessage('null'), false);
assert.equal(isSilentMessage('nope'), false);

console.log('ok: app player');
