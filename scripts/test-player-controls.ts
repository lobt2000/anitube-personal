import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import {
  PLAYER_CONTROLS_JS,
  parseControlsMessage,
  playerCommand,
} from '../src/anitube/playerControls';

type Post = Record<string, unknown>;

/** The page script against a stand-in for the site: a list of episodes and a player iframe. */
function page(src: string) {
  const posts: Post[] = [];
  const sent: { message: unknown; origin: string }[] = [];
  let now = 1_000_000;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const onMessage: ((event: unknown) => void)[] = [];

  const scrolled: string[] = [];
  const frame = (url: string) => ({
    src: url,
    loading: 'lazy',
    scrollIntoView: () => scrolled.push(url),
    contentWindow: {
      postMessage: (message: unknown, origin: string) =>
        sent.push({ message: JSON.parse(JSON.stringify(message)), origin }),
    },
  });
  let iframe = frame(src);
  const item = (n: number) => ({
    firstChild: { nodeType: 3, textContent: `${n} серія`, nextSibling: null },
    getAttribute: () => '0_0',
    querySelector: () => null,
    closest: () => null,
    click: () => {
      active = items[n - 1];
      iframe = frame(src);
    },
  });
  const items = [item(1), item(2)];
  let active = items[0];
  const countdown = { shown: false, cancelled: 0, click: () => (countdown.cancelled += 1) };

  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (m: string) => posts.push(JSON.parse(m)) },
    addEventListener: (_type: string, fn: (event: unknown) => void) => onMessage.push(fn),
  };
  class FakeDate extends Date {
    static override now() {
      return now;
    }
  }
  runInNewContext(PLAYER_CONTROLS_JS, {
    window,
    URL,
    Date: FakeDate,
    location: { pathname: '/6085-x.html' },
    MutationObserver: class {
      observe() {}
    },
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ at: now + ms, fn, id: nextId });
      return nextId++;
    },
    clearTimeout: (id: number) => {
      timers = timers.filter((t) => t.id !== id);
    },
    document: {
      documentElement: { classList: { contains: () => false } },
      querySelector: (selector: string) => {
        if (selector.includes('iframe')) return iframe;
        if (selector.includes('li.active')) return active;
        if (selector.includes('cd-cancel')) return countdown.shown ? countdown : null;
        return selector === '.playlists-ajax' ? {} : null;
      },
      querySelectorAll: (selector: string) => (selector.includes('li[data-file]') ? items : []),
    },
  });
  return {
    posts,
    sent,
    countdown,
    scrolled,
    frame: () => iframe,
    api: window.__atpPlayer as Record<string, (...args: unknown[]) => void>,
    emit: (data: unknown, source: unknown = iframe.contentWindow) =>
      onMessage.forEach((fn) => fn({ data, source })),
    /** Let time pass, running what comes due. */
    pass: (ms: number) => {
      const until = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = Math.max(now, due.at);
        due.fn();
      }
      now = until;
    },
    last: (type: string) => posts.filter((p) => p.type === type).at(-1),
  };
}
const commands = (p: ReturnType<typeof page>) => p.sent.splice(0).map((s) => s.message);

// Ashdi: nothing is sent before the episode runs, and nothing at all to an ad
{
  const p = page('https://ashdi.vip/vod/1');
  assert.equal(p.last('tracks')?.fresh, true);
  p.api.setSpeed(2);
  p.api.seekBy(85);
  p.emit({ event: 'vast_start', time: 0 });
  p.api.seekBy(85);
  p.api.setSpeed(2);
  assert.deepEqual(commands(p), [], 'ads are left alone');
  assert.equal(p.last('playback')?.state, 'ad');

  // The chosen speed starts with the episode; a bare "2" would be a menu item to Ashdi
  p.emit({ event: 'time', time: 1, duration: 1440 });
  assert.deepEqual(commands(p), [{ api: 'speed', set: '2.0' }]);
  assert.deepEqual(p.last('playback'), {
    type: 'playback',
    newsId: '6085',
    episode: 1,
    state: 'playing',
    time: 1,
    duration: 1440,
    speed: 2,
    supported: true,
  });
  p.api.setSpeed(1.25);
  assert.deepEqual(commands(p), [{ api: 'speed', set: '1.25' }]);

  // An ad in the middle
  p.emit({ event: 'vast_Impression' });
  p.api.seekBy(10);
  assert.deepEqual(commands(p), []);
}

// Fenix: its own commands, and the place between its rare reports is counted on
{
  const p = page('https://fenixplay.xyz/vod/abc');
  p.emit({ fenix: true, event: 'timeupdate', time: 100, duration: 1440 });
  p.pass(4000);
  p.api.seekBy(10);
  p.api.seekBy(10);
  assert.deepEqual(commands(p), [
    { action: 'player_seek', value: 114 },
    { action: 'player_seek', value: 124 },
  ]);
  // A report sent before the jump does not move it back
  p.emit({ fenix: true, event: 'timeupdate', time: 104, duration: 1440 });
  p.api.seekBy(-10);
  assert.deepEqual(commands(p), [{ action: 'player_seek', value: 114 }]);
  p.api.seekBy(5000);
  assert.deepEqual(commands(p), [{ action: 'player_seek', value: 1438 }], 'not past the end');
}

// Messages from anything but the player's own iframe are ignored
{
  const p = page('https://moonanime.net/iframe/a');
  p.emit({ event: 'time', time: 50, duration: 1440 }, {});
  assert.equal(p.last('playback')?.state, 'idle');
  p.emit('text');
  p.emit(null);
  p.emit({ event: 'time', time: 50, duration: 1440 });
  p.api.setSpeed(2);
  assert.deepEqual(commands(p), [{ api: 'speed', set: 2 }], 'Moon takes the number');
  // Changed in the player's own menu
  p.emit({ event: 'speed', data: 1.5 });
  assert.equal(p.last('playback')?.speed, 1.5);
  p.emit({ event: 'pause', time: 51 });
  assert.equal(p.last('playback')?.state, 'paused');
  p.emit({ event: 'time', time: 51 });
  assert.equal(p.last('playback')?.state, 'paused', 'a stray report is not playing');
  p.emit({ event: 'resumed' });
  assert.equal(p.last('playback')?.state, 'playing');
}

// A steady stream of reports is passed on every 10 s
{
  const p = page('https://moonanime.net/iframe/a');
  p.emit({ event: 'time', time: 1, duration: 1440 });
  const before = p.posts.length;
  for (let s = 2; s <= 31; s++) {
    p.pass(1000);
    p.emit({ event: 'time', time: s, duration: 1440 });
  }
  assert.equal(p.posts.length - before, 3);
}

// «До кінця серії»: stops before the end, once
{
  const p = page('https://ashdi.vip/vod/1');
  p.emit({ event: 'time', time: 1400, duration: 1440 });
  p.api.stopAtEnd(true);
  p.pass(38_000);
  assert.deepEqual(commands(p), []);
  p.pass(1000);
  assert.deepEqual(commands(p), [{ api: 'pause' }]);
  assert.equal(p.posts.filter((m) => m.type === 'slept').length, 1);
  assert.equal(p.last('playback')?.state, 'paused');
}
// ...and if the end came first, the site's «Наступна серія» countdown is cancelled
{
  const p = page('https://ashdi.vip/vod/1');
  p.emit({ event: 'time', time: 1400, duration: 1440 });
  p.api.stopAtEnd(true);
  p.countdown.shown = true;
  p.emit({ event: 'end' });
  p.pass(100);
  assert.equal(p.countdown.cancelled, 1);
}

// The sleep timer going off during an ad pauses the episode after it
{
  const p = page('https://ashdi.vip/vod/1');
  p.emit({ event: 'vast_start' });
  p.api.pause();
  assert.deepEqual(commands(p), []);
  p.emit({ event: 'time', time: 1, duration: 1440 });
  assert.deepEqual(commands(p), [{ api: 'pause' }]);
}

// Picking an episode starts it at the chosen speed
{
  const p = page('https://moonanime.net/iframe/a');
  p.api.setSpeed(1.5);
  p.emit({ event: 'time', time: 300, duration: 1440 });
  commands(p);
  p.api.select('0_0', 1, true);
  assert.equal(p.last('playback')?.episode, 2);
  assert.equal(p.frame().loading, 'eager', 'the site loads it lazily, off screen never');
  assert.equal(p.scrolled.length, 1);
  assert.equal(p.last('playback')?.state, 'idle');
  assert.equal(p.last('tracks')?.fresh, false);
  p.emit({ event: 'init' });
  p.pass(500);
  assert.deepEqual(commands(p), [{ api: 'play' }]);
  p.emit({ event: 'time', time: 0.5, duration: 1440 });
  assert.deepEqual(commands(p), [{ api: 'speed', set: 1.5 }], 'another episode starts from its beginning');
}

// Tortuga does not announce its ads: the position going quiet gives them away
{
  const p = page('https://tortuga.tw/vod/1');
  p.emit({ event: 'time', time: 0.2, duration: 1440 });
  assert.equal(p.last('playback')?.state, 'playing');
  p.pass(2000);
  assert.equal(p.last('playback')?.state, 'ad');
  assert.equal(p.last('playback')?.time, 0, 'the time of the ad is not counted');
  p.api.seekBy(85);
  p.api.setSpeed(2);
  assert.deepEqual(commands(p), [], 'its ads are left alone too');
  p.emit({ event: 'time', time: 0.5, duration: 1440 });
  assert.equal(p.last('playback')?.state, 'playing');
  assert.deepEqual(commands(p), [{ api: 'speed', set: '2.0' }]);
  // Paused is not an ad
  p.emit({ event: 'pause', time: 1 });
  p.pass(5000);
  assert.equal(p.last('playback')?.state, 'paused');
}
// Fenix reports every 5 s: quiet is normal
{
  const p = page('https://fenixplay.xyz/vod/a');
  p.emit({ event: 'timeupdate', time: 10, duration: 1440 });
  p.pass(4900);
  assert.equal(p.last('playback')?.state, 'playing');
}

// Messages on the app's side
assert.equal(parseControlsMessage('nope'), null);
assert.equal(parseControlsMessage('null'), null);
assert.equal(parseControlsMessage('{"type":"watched","newsId":"1","episode":5}'), null);
assert.equal(parseControlsMessage('{"type":"playback","state":"flying","episode":1,"time":1,"duration":1,"speed":1}'), null);
assert.equal(parseControlsMessage('{"type":"tracks","tracks":[],"active":{"id":5,"index":0}}'), null);
assert.deepEqual(parseControlsMessage('{"type":"slept"}'), { type: 'slept' });
assert.deepEqual(
  parseControlsMessage(
    '{"type":"tracks","newsId":"1","tracks":[{"id":"0","labels":["A",5],"episodes":[{"n":1,"label":"1 серія"}]},7],"active":{"id":"0","index":0}}',
  ),
  {
    type: 'tracks',
    newsId: '1',
    tracks: [{ id: '0', labels: ['A'], episodes: [{ n: 1, label: '1 серія', watched: false }] }],
    active: { id: '0', index: 0 },
    fresh: false,
  },
);
assert.equal(
  playerCommand('select', '0_1"', 2, true),
  'window.__atpPlayer && window.__atpPlayer.select("0_1\\"", 2, true); true;',
);

console.log('ok: player controls');
