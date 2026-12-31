import assert from 'node:assert/strict';
import { backupFileName, parseBackup } from '../src/services/backupFormat';

assert.throws(() => parseBackup('not json'), /не є JSON/);
assert.throws(() => parseBackup('{"app":"other"}'), /не резервна копія/);
assert.throws(() => parseBackup('{"app":"anitube-personal","version":99}'), /новішою версією/);

const parsed = parseBackup(
  JSON.stringify({
    app: 'anitube-personal',
    version: 1,
    username: 'My_Nick',
    titles: [
      { url: 'https://anitube.in.ua/1-a.html', name: 'A', status: 'planned', favorite: true, watchedEpisode: 3, genres: ['x', 5], track: ['ОЗВУЧЕННЯ', 7, '4UA'] },
      { url: 'https://evil.example/2-b.html', name: 'B' }, // foreign URL dropped
      { url: 'https://anitube.in.ua/3-c.html', name: 'C', status: 'bogus', watchedEpisode: -4 },
      { name: 'no url' },
    ],
    history: [
      { url: 'https://anitube.in.ua/1-a.html', event: 'opened', at: '2026-12-01T10:00:00.000Z' },
      { url: 'https://anitube.in.ua/1-a.html', event: 'opened', at: 'not a date' },
    ],
    hidden: [{ url: 'https://anitube.in.ua/9-z.html' }, {}],
  }),
);

assert.equal(parsed.username, 'My_Nick');
assert.deepEqual(parsed.titles.map((t) => t.name), ['A', 'C']);
assert.equal(parsed.titles[0].favorite, true);
assert.deepEqual(parsed.titles[0].genres, ['x'], 'non-string genres dropped');
assert.equal(parsed.titles[1].status, 'watching', 'unknown status falls back');
assert.equal(parsed.titles[1].watchedEpisode, 0, 'negative progress clamped');
const statusOf = (status: string) =>
  parseBackup(
    JSON.stringify({
      app: 'anitube-personal',
      version: 1,
      titles: [{ url: 'https://anitube.in.ua/1-a.html', name: 'A', status }],
    }),
  ).titles[0].status;
assert.equal(statusOf('ongoing'), 'watching', 'legacy ongoing → watching');
assert.equal(statusOf('finished'), 'completed', 'legacy finished → completed');
assert.equal(statusOf('toString'), 'watching', 'prototype keys are not statuses');
assert.equal(statusOf('on_hold'), 'on_hold');
assert.deepEqual(parsed.titles[0].track, ['ОЗВУЧЕННЯ', '4UA']);
assert.equal(parsed.titles[1].track, null, 'older backups have no dub');
assert.equal(parsed.history.length, 1, 'invalid dates dropped');
assert.equal(parsed.hidden.length, 1);
assert.equal(backupFileName(new Date('2026-12-23T09:00:00Z')), 'anitube-backup-2026-12-23.json');

console.log('ok: backup format');

// Untrusted values: null rows, foreign addresses, fractions; the place in the video is kept.
{
  const backup = parseBackup(
    JSON.stringify({
      app: 'anitube-personal',
      version: 1,
      titles: [
        null,
        { url: 'http://anitube.in.ua/1-a.html', name: 'A', posterUrl: 'file:///x.png', watchedEpisode: 2.7, episodesTotal: -1, playEpisode: 3, playTime: 65 },
      ],
      history: [null, { url: 'https://evil.example/', at: '2026-12-01T10:00:00.000Z' }],
      hidden: [{ url: 'javascript:alert(1)' }, null],
    }),
  );
  const [title] = backup.titles;
  assert.equal(title.url, 'https://anitube.in.ua/1-a.html');
  assert.equal(title.posterUrl, null);
  assert.deepEqual([title.watchedEpisode, title.episodesTotal], [2, null]);
  assert.deepEqual([title.playEpisode, title.playTime], [3, 65]);
  assert.deepEqual([backup.history.length, backup.hidden.length], [0, 0]);
}
