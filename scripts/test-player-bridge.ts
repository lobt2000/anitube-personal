import assert from 'node:assert/strict';
import {
  PLAYER_BRIDGE_JS,
  parsePlayerMessage,
  progressFromSite,
} from '../src/anitube/playerBridge';

// Messages from the injected page script
assert.deepEqual(parsePlayerMessage('{"type":"watched","newsId":"6085","episode":5}'), {
  type: 'watched',
  newsId: '6085',
  episode: 5,
});
assert.equal(parsePlayerMessage('not json'), null);
assert.equal(parsePlayerMessage('{"type":"watched","newsId":"6085","episode":"5"}'), null);
assert.equal(parsePlayerMessage('{"type":"page","items":[]}'), null, 'other WebView messages');
assert.deepEqual(parsePlayerMessage('{"type":"fullscreen","on":true}'), {
  type: 'fullscreen',
  on: true,
});
assert.equal(parsePlayerMessage('{"type":"fullscreen","on":"yes"}'), null);
assert.deepEqual(parsePlayerMessage('{"type":"toggleFullscreen"}'), { type: 'toggleFullscreen' });

const watched = { type: 'watched', newsId: '6085', episode: 5 } as const;

// Moves progress forward only, and only for the title that is open
assert.equal(progressFromSite(watched, '6085', 3), 5);
assert.equal(progressFromSite(watched, '6085', 5), null, 'already there');
assert.equal(progressFromSite(watched, '6085', 7), null, 'never moves back');
assert.equal(progressFromSite(watched, '9999', 0), null, 'another title opened inside the player');
assert.equal(progressFromSite(watched, null, 0), null, 'preview without a tracked title');

// The script reads the site's own marks and posts through the WebView bridge
assert.match(PLAYER_BRIDGE_JS, /playlists-view\.watched/);
assert.match(PLAYER_BRIDGE_JS, /ReactNativeWebView\.postMessage/);
assert.doesNotThrow(() => new Function(PLAYER_BRIDGE_JS), 'valid JavaScript');

// Run the page script against a stand-in for the site's episode list
{
  const text = (value: string) => ({ nodeType: 3, textContent: value, nextSibling: null as unknown });
  function li(label: string) {
    const first = text(label);
    first.nextSibling = { nodeType: 1, textContent: '', nextSibling: null }; // the .playlists-view span
    return { firstChild: first };
  }
  const marks = [li('3 серія'), li('12 серія '), li('Трейлер')].map((item) => ({
    closest: () => item,
  }));
  // Progress saved on the account (any device): one bar, on the last episode played.
  const bar = (label: string, pct: string) => ({
    closest: () => li(label),
    getAttribute: (name: string) => (name === 'data-pct' ? pct : null),
  });
  const bars: ReturnType<typeof bar>[] = [];
  const posted: string[] = [];
  let timers: (() => void)[] = [];
  const scrolledTo: number[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const flushTimers = () => timers.splice(0).forEach((fn) => fn());
  const windowListeners: Record<string, (() => void)[]> = {};
  const fireWindow = (type: string) => (windowListeners[type] ?? []).forEach((fn) => fn());
  let observed: (() => void) | null = null;
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
    scrollY: 0,
    scrollTo: (_x: number, y: number) => scrolledTo.push(y),
    addEventListener: (type: string, listener: () => void) => {
      (windowListeners[type] ??= []).push(listener);
    },
  };
  class FakeObserver {
    constructor(callback: () => void) {
      observed = callback;
    }
    observe() {}
  }
  window.MutationObserver = FakeObserver;
  let exits = 0;
  const sandbox = {
    window,
    MutationObserver: FakeObserver,
    location: { pathname: '/6085-monolog-travnic-3-sezon.html' },
    performance: { getEntriesByType: () => [{ responseStatus: 200 }] },
    // Queued like a real timer; flushTimers() runs them.
    setTimeout: (fn: () => void) => timers.push(fn),
    clearTimeout: () => {
      timers = [];
    },
    document: {
      body: {},
      exitFullscreen: () => {
        exits += 1;
        return Promise.resolve();
      },
      fullscreenElement: null as unknown,
      querySelector: () => ({}),
      querySelectorAll: (selector: string) =>
        selector.includes('ep-progress-bar') ? bars : marks,
      addEventListener: (type: string, listener: () => void) => {
        (listeners[type] ??= []).push(listener);
      },
    },
  };
  const { runInNewContext } = await import('node:vm');
  runInNewContext(PLAYER_BRIDGE_JS, sandbox);
  assert.deepEqual(posted.map((m) => JSON.parse(m)), [
    { type: 'watched', newsId: '6085', episode: 12 },
  ]);

  // Page changes without a higher mark post nothing new; a higher mark posts once
  const changed = observed as unknown as () => void;
  changed();
  changed(); // a burst of DOM changes is handled once
  assert.equal(timers.length, 1);
  flushTimers();
  assert.equal(posted.length, 1);
  marks.push({ closest: () => li('13 серія') });
  changed();
  flushTimers();
  assert.equal(JSON.parse(posted.at(-1)!).episode, 13);
  assert.equal(posted.length, 2);

  // Watched on another device: the account's progress bar counts from 85% (the site's
  // own "watched" mark), on the episode it sits on
  bars.push(bar('14 серія', '84%'));
  changed();
  flushTimers();
  assert.equal(posted.length, 2, 'not watched yet at 84%');
  bars[0] = bar('15 серія', '88%');
  changed();
  flushTimers();
  assert.equal(JSON.parse(posted.at(-1)!).episode, 15);
  assert.equal(posted.length, 3);
  posted.splice(2);

  // Fullscreen in or out (the iframe's video going fullscreen fires this in the page too);
  // Chromium fires the prefixed event as well, so each change is posted once
  const fire = () =>
    [...(listeners.fullscreenchange ?? []), ...(listeners.webkitfullscreenchange ?? [])].forEach(
      (fn) => fn(),
    );
  sandbox.document.fullscreenElement = {};
  fire();
  sandbox.document.fullscreenElement = null;
  fire();
  assert.deepEqual(posted.slice(2).map((m) => JSON.parse(m)), [
    { type: 'fullscreen', on: true },
    { type: 'fullscreen', on: false },
  ]);

  // Leaving fullscreen puts the page back where it was (it jumps to the top otherwise)
  flushTimers(); // the scroll-back after the exit above
  scrolledTo.length = 0;
  window.scrollY = 1200;
  fireWindow('scroll');
  sandbox.document.fullscreenElement = {};
  fire();
  window.scrollY = 0; // the page moving under the fullscreen video is not the user
  fireWindow('scroll');
  sandbox.document.fullscreenElement = null;
  fire();
  flushTimers();
  assert.ok(scrolledTo.length > 0, 'scrolled back');
  assert.ok(scrolledTo.every((y) => y === 1200), 'to where it was before fullscreen');

  // A touch while it scrolls back stops it: the user is scrolling themselves
  scrolledTo.length = 0;
  sandbox.document.fullscreenElement = {};
  fire();
  sandbox.document.fullscreenElement = null;
  fire();
  fireWindow('touchstart');
  flushTimers();
  assert.ok(scrolledTo.length <= 1, 'no scrolling back after the touch');
  assert.equal(exits, 0, "on the site's page the player's fullscreen is its own");

  // On the app's page the player's button is the app's
  const press = () => {
    posted.length = 0;
    sandbox.document.fullscreenElement = {};
    fire();
    assert.deepEqual(posted, [], 'nothing before it is left');
    sandbox.document.fullscreenElement = null;
    fire();
    return posted.map((m) => JSON.parse(m));
  };
  window.__atpStart = { resumeAt: 0 };
  assert.deepEqual(press(), [{ type: 'toggleFullscreen' }]);
  assert.deepEqual(press(), [{ type: 'toggleFullscreen' }], 'every time');
  assert.equal(exits, 2);
}

// The page's own HTTP error is reported (a refused link prefetch never gets here: it loads no page)
{
  const { runInNewContext } = await import('node:vm');
  const run = (status: number | undefined, extra: Record<string, unknown> = {}) => {
    const posted: string[] = [];
    const window = {
      ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
      addEventListener: () => {},
      ...extra,
    };
    runInNewContext(PLAYER_BRIDGE_JS, {
      window,
      location: { pathname: '/' },
      performance: { getEntriesByType: () => [{ responseStatus: status }] },
      document: { body: null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
    });
    return posted.map((m) => JSON.parse(m));
  };
  assert.deepEqual(run(503), [{ type: 'httpError', status: 503 }]);
  assert.deepEqual(run(200), []);
  assert.deepEqual(run(undefined), [], 'older WebView without responseStatus');
  assert.deepEqual(run(403, { _cf_chl_opt: {} }), [], 'a Cloudflare check stays visible to be solved');
}
assert.deepEqual(parsePlayerMessage('{"type":"httpError","status":503}'), {
  type: 'httpError',
  status: 503,
});
assert.equal(parsePlayerMessage('{"type":"httpError","status":"503"}'), null);

console.log('ok: player bridge');
