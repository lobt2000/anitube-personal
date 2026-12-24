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
  const posted: string[] = [];
  const timers: (() => void)[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  const flushTimers = () => timers.splice(0).forEach((fn) => fn());
  let observed: (() => void) | null = null;
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
  };
  class FakeObserver {
    constructor(callback: () => void) {
      observed = callback;
    }
    observe() {}
  }
  window.MutationObserver = FakeObserver;
  const sandbox = {
    window,
    MutationObserver: FakeObserver,
    location: { pathname: '/6085-monolog-travnic-3-sezon.html' },
    // Queued like a real timer; flushTimers() runs them.
    setTimeout: (fn: () => void) => timers.push(fn),
    document: {
      body: {},
      fullscreenElement: null as unknown,
      querySelector: () => ({}),
      querySelectorAll: () => marks,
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
}

console.log('ok: player bridge');
