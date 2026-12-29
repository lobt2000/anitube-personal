/**
 * Page script behind the app's player bar (speed, seeking, sleep, episodes, full screen).
 *
 * The video plays in a cross-origin iframe, but AniTube's players take commands by
 * postMessage and report their position the same way: the site itself uses this to
 * resume an episode. Ashdi, Tortuga and Moon speak Playerjs ({api, set}), Fenix its own
 * dialect ({action, value}).
 *
 * Commands only go out once the episode itself is running, never during an ad: the
 * players' ads are theirs to show, and the app does not touch them.
 *
 * Posts:
 * - playback: position and state, on every change and every REPORT_MS while playing;
 * - tracks: the page's dubs, players and episodes (its own list, no extra requests);
 * - slept: the «до кінця серії» timer paused the video.
 */
export const PLAYER_CONTROLS_JS = String.raw`
(function () {
  if (window.__atpPlayer) return;
  var REPORT_MS = 10000;
  var QUIET_MS = 2000;
  var FENIX = { pause: 'player_pause', play: 'player_play', seek: 'player_seek', speed: 'player_speed' };

  function post(message) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
  }
  var newsId = (location.pathname.match(/\/(\d+)-[^\/]+\.html/) || [])[1] || null;

  // ---- The page's episode list ----

  function all(selector, from) {
    return Array.prototype.slice.call((from || document).querySelectorAll(selector));
  }
  // The label is the text of the item itself; marks and bars are its children.
  function labelOf(li) {
    var text = '';
    for (var node = li.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3) text += node.textContent;
    }
    return text.replace(/\s+/g, ' ').trim();
  }
  function episodeOf(li) {
    var m = li && labelOf(li).match(/^(\d+)\s*серія/i);
    return m ? parseInt(m[1], 10) : 0;
  }
  function rows() { return all('.playlists-lists .playlists-items'); }
  function episodeItems() { return all('.playlists-videos li[data-file]'); }
  function activeItem() { return document.querySelector('.playlists-videos li.active.pl-vis'); }
  function isWatched(li) {
    if (li.querySelector('.playlists-view.watched')) return true;
    var bar = li.querySelector('.ep-progress-bar[data-pct]');
    return !!bar && parseFloat(bar.getAttribute('data-pct')) >= 85;
  }

  // Data ids are paths: tab "0_1" holds tab "0_1_2", which holds the episodes "0_1_2".
  function readTracks() {
    var names = {};
    var levels = rows();
    levels.forEach(function (row) {
      all('li[data-id]', row).forEach(function (li) { names[li.getAttribute('data-id')] = labelOf(li); });
    });
    var byId = {};
    var tracks = [];
    var active = activeItem();
    var current = null;
    episodeItems().forEach(function (li) {
      var id = li.getAttribute('data-id') || '';
      var track = byId[id];
      if (!track) {
        var parts = id.split('_');
        var labels = [];
        for (var i = 0; i < levels.length; i++) {
          var name = names[parts.slice(0, i + 2).join('_')];
          if (name) labels.push(name);
        }
        track = byId[id] = { id: id, labels: labels, episodes: [] };
        tracks.push(track);
      }
      if (li === active) current = { id: id, index: track.episodes.length };
      track.episodes.push({ n: episodeOf(li), label: labelOf(li), watched: isWatched(li) });
    });
    return { tracks: tracks, active: current };
  }

  var lastTracks = '';
  function reportTracks() {
    var found = readTracks();
    if (!found.tracks.length || !found.active) return;
    var key = JSON.stringify(found);
    if (key === lastTracks) return;
    // First look at the list, and the site restored nothing: its first dub, first
    // episode, no saved position. Only then may the app pick the user's usual dub.
    var fresh = !window.__atpStart && !lastTracks && episodeItems()[0] === activeItem() &&
      !document.querySelector('.playlists-videos .ep-progress-bar[data-pct]');
    lastTracks = key;
    post({ type: 'tracks', newsId: newsId, tracks: found.tracks, active: found.active, fresh: fresh });
  }

  // ---- The player ----

  function kindOf(src) {
    if (/fenixplay\./.test(src)) return 'fenix';
    if (/moonanime\./.test(src)) return 'moon';
    if (/ashdi\.|tortuga\./.test(src)) return 'playerjs';
    return '';
  }
  function currentFrame() { return document.querySelector('.playlists-iframe iframe'); }

  var frame = null;
  var state = 'idle';
  // The last reported position and when it came.
  var time = 0, timeAt = 0, duration = 0;
  var speed = 1;
  var wantedSpeed = 1;
  // For the episode being loaded: start it, continue from here.
  var autoPlay = false, resumeAt = 0;
  // Set by the app's own page (playerShell.ts), which opens the right episode itself.
  var chosen = window.__atpStart;
  if (chosen) resumeAt = chosen.resumeAt;
  var pauseWhenReady = false;
  var stopAtEnd = false, stopTimer = null;
  var ignoreTimeUntil = 0;
  var quietTimer = null;
  var lastPost = 0;

  function useFrame(next) {
    if (next === frame) return;
    frame = next;
    state = 'idle';
    time = 0; timeAt = 0; duration = 0; speed = 1;
    ignoreTimeUntil = 0;
    clearTimeout(stopTimer);
    clearTimeout(quietTimer);
    report();
  }
  function running() { return state === 'playing' || state === 'paused'; }

  function send(command, value) {
    if (!frame || !frame.contentWindow) return;
    var kind = kindOf(frame.src);
    try {
      if (kind === 'fenix') {
        var action = { action: FENIX[command] };
        if (value !== undefined) action.value = value;
        frame.contentWindow.postMessage(action, new URL(frame.src).origin);
      } else if (kind) {
        var api = { api: command };
        if (value !== undefined) api.set = value;
        frame.contentWindow.postMessage(api, '*');
      }
    } catch (e) {}
  }

  // A plain 2 means "item 2 of the speed menu" to Ashdi and Tortuga; "2.0" means 2x.
  function sendSpeed(value) {
    var text = String(value);
    var isPlayerjs = kindOf(frame.src) === 'playerjs';
    send('speed', isPlayerjs ? (text.indexOf('.') < 0 ? text + '.0' : text) : value);
    // Fenix does not report its speed.
    speed = value;
  }

  // Fenix reports the position every 5 s only, so count on from the last report.
  function position() {
    if (state !== 'playing') return time;
    var now = time + (Date.now() - timeAt) / 1000 * speed;
    return duration ? Math.min(now, duration) : now;
  }
  function moveTo(target) {
    var to = Math.max(0, duration ? Math.min(target, duration - 2) : target);
    send('seek', to);
    time = to;
    timeAt = Date.now();
    // Reports of the old position may still be on their way.
    ignoreTimeUntil = Date.now() + 1000;
    planStop();
    report();
  }

  function report() {
    lastPost = Date.now();
    post({
      type: 'playback',
      newsId: newsId,
      episode: episodeOf(activeItem()),
      state: state,
      time: Math.floor(position()),
      duration: Math.floor(duration),
      speed: speed,
      supported: !!frame && !!kindOf(frame.src)
    });
  }
  function setState(next) {
    if (state === next) return;
    state = next;
    report();
  }

  // «До кінця серії»: stop just before the end, so the site does not go to the next one.
  function planStop() {
    clearTimeout(stopTimer);
    if (!stopAtEnd || state !== 'playing' || !duration) return;
    var left = (duration - position() - 1.5) / speed;
    stopTimer = setTimeout(function () {
      if (!stopAtEnd || state !== 'playing') return;
      if (duration - position() > 3) planStop();
      else sleepNow();
    }, Math.max(0, left * 1000));
  }
  function sleepNow() {
    stopAtEnd = false;
    clearTimeout(stopTimer);
    send('pause');
    post({ type: 'slept' });
    // This close to the end not every player reports the pause.
    time = position();
    if (state === 'playing') setState('paused');
  }
  function cancelCountdown() {
    var button = document.querySelector('.next-episode-countdown .cd-cancel');
    if (button) button.click();
  }

  // Tortuga says nothing of its ads, and the video may run for a moment before one. It
  // reports the position several times a second, so silence means an ad (or a stall).
  function watchForQuiet() {
    clearTimeout(quietTimer);
    if (!frame || !/tortuga\./.test(frame.src)) return;
    quietTimer = setTimeout(function () {
      if (state !== 'playing') return;
      clearTimeout(stopTimer);
      state = 'ad';
      report();
    }, QUIET_MS);
  }

  function onTime(value, total) {
    if (!(value > 0)) return;
    if (total > 0) duration = total;
    if (Date.now() < ignoreTimeUntil && Math.abs(value - time) > 5) return;
    var starting = state === 'idle' || state === 'ad' || state === 'ended';
    time = value;
    timeAt = Date.now();
    watchForQuiet();
    if (starting) {
      state = 'playing';
      if (wantedSpeed !== speed) sendSpeed(wantedSpeed);
      if (pauseWhenReady) {
        pauseWhenReady = false;
        send('pause');
      }
      var target = resumeAt;
      resumeAt = 0;
      if (target > value + 5) moveTo(target);
      else report();
    } else if (Date.now() - lastPost >= REPORT_MS) {
      report();
    }
    planStop();
  }

  window.addEventListener('message', function (event) {
    var now = currentFrame();
    if (!now || event.source !== now.contentWindow) return;
    useFrame(now);
    var d = event.data;
    if (!d || typeof d !== 'object' || typeof d.event !== 'string') return;
    switch (d.event) {
      case 'init':
      case 'ready':
        if (autoPlay) {
          autoPlay = false;
          setTimeout(function () { send('play'); }, 500);
        }
        break;
      case 'time':
      case 'timeupdate':
        onTime(parseFloat(d.time || d.data || 0), parseFloat(d.duration || 0));
        break;
      case 'duration':
        if (parseFloat(d.data || d.duration) > 0) duration = parseFloat(d.data || d.duration);
        break;
      case 'play':
      case 'resumed':
        if (state === 'paused') {
          timeAt = Date.now();
          setState('playing');
          planStop();
        }
        break;
      case 'pause':
      case 'paused':
        if (state === 'playing') {
          if (parseFloat(d.time) > 0) time = parseFloat(d.time);
          else time = position();
          clearTimeout(stopTimer);
          setState('paused');
        }
        break;
      case 'speed':
        if (parseFloat(d.data) > 0 && parseFloat(d.data) !== speed && running()) {
          time = position();
          timeAt = Date.now();
          speed = parseFloat(d.data);
          planStop();
          report();
        }
        break;
      case 'end':
      case 'ended':
        if (stopAtEnd) {
          sleepNow();
          // The site shows its countdown right after this event.
          setTimeout(cancelCountdown, 50);
          setTimeout(cancelCountdown, 600);
        }
        setState('ended');
        break;
      case 'ad_start':
      case 'vast_start':
      case 'vast_Impression':
        time = position();
        clearTimeout(stopTimer);
        setState('ad');
        break;
    }
  });

  // ---- Full screen inside the page, so the app's buttons can stay on top ----

  var CSS =
    'html.atp-full,html.atp-full body{overflow:hidden!important}' +
    'html.atp-full [data-atp-up]{z-index:auto!important;transform:none!important;filter:none!important;' +
    'contain:none!important;overflow:visible!important}' +
    'html.atp-full .playlists-iframe{position:fixed!important;top:0!important;left:0!important;' +
    'width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;' +
    'margin:0!important;padding:0!important;border-radius:0!important;background:#000!important;' +
    'z-index:2147483647!important}' +
    'html.atp-full .playlists-iframe iframe{position:absolute!important;top:0!important;left:0!important;' +
    'width:100%!important;height:100%!important}';
  function expand(on) {
    var box = document.querySelector('.playlists-iframe');
    if (!box) return;
    var html = document.documentElement;
    if (on === html.classList.contains('atp-full')) return;
    if (on) {
      if (!document.getElementById('atp-full-css')) {
        var style = document.createElement('style');
        style.id = 'atp-full-css';
        style.textContent = CSS;
        document.head.appendChild(style);
      }
      // Moving the iframe would reload it, so its parents make way instead.
      for (var el = box.parentElement; el && el !== html; el = el.parentElement) {
        el.setAttribute('data-atp-up', '');
      }
      html.classList.add('atp-full');
    } else {
      html.classList.remove('atp-full');
      // Back to the video, wherever the page was before: it may still be playing.
      // Again after the app has turned the screen back to portrait.
      [0, 300, 1000].forEach(function (delay) {
        setTimeout(function () {
          if (!html.classList.contains('atp-full')) box.scrollIntoView({ block: 'center' });
        }, delay);
      });
    }
  }

  // ---- Choosing an episode ----

  function select(id, index, play) {
    var li = episodeItems().filter(function (item) { return item.getAttribute('data-id') === id; })[index];
    if (!li) return;
    var from = activeItem();
    // Another dub of the same episode goes on from the same place.
    var carry = from && from !== li && episodeOf(li) > 0 && episodeOf(from) === episodeOf(li) ? position() : 0;
    // While the site restores a saved episode, its tabs only filter the list; without
    // this every tab on the way would load an episode of its own.
    var ajax = li.closest('.playlists-ajax');
    var data = window.jQuery && ajax ? window.jQuery(ajax) : null;
    var parts = id.split('_');
    if (data) data.data('isRestoring', true);
    try {
      rows().forEach(function (row, i) {
        var tab = row.querySelector('li[data-id="' + parts.slice(0, i + 2).join('_') + '"]');
        if (tab && !tab.classList.contains('active')) tab.click();
      });
    } finally {
      if (data) data.data('isRestoring', false);
    }
    // The site ignores a second episode click within half a second.
    window._episodeClickLock = false;
    autoPlay = !!play;
    resumeAt = carry > 10 ? carry : 0;
    li.click();
    var next = currentFrame();
    if (play && next) {
      // The site loads its player lazily: off screen it would never start.
      next.loading = 'eager';
      if (!document.documentElement.classList.contains('atp-full')) {
        next.scrollIntoView({ block: 'center' });
      }
    }
    useFrame(next);
    reportTracks();
  }

  window.__atpPlayer = {
    seekBy: function (seconds) { if (running()) moveTo(position() + seconds); },
    setSpeed: function (value) {
      wantedSpeed = value;
      if (!running()) return;
      time = position();
      timeAt = Date.now();
      sendSpeed(value);
      planStop();
      report();
    },
    // In an ad the pause waits for the episode.
    pause: function () { if (running()) send('pause'); else pauseWhenReady = true; },
    stopAtEnd: function (on) { stopAtEnd = on; planStop(); },
    select: select,
    expand: expand
  };

  // ---- Start ----

  var root = document.querySelector('.playlists-ajax');
  if (!root) return;
  var timer = null;
  new MutationObserver(function () {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      useFrame(currentFrame());
      reportTracks();
    }, 300);
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-pct'] });
  useFrame(currentFrame());
  reportTracks();
})();
true;
`;

export type PlaybackState = 'idle' | 'ad' | 'playing' | 'paused' | 'ended';

export type PlaybackMessage = {
  type: 'playback';
  newsId: string | null;
  /** 0 when the page does not number it (a film, a trailer). */
  episode: number;
  state: PlaybackState;
  /** Whole seconds. */
  time: number;
  duration: number;
  speed: number;
  /** False for a player the script can't talk to. */
  supported: boolean;
};

/** One dub in one player: the tabs leading to it and its episodes. */
export type Track = {
  id: string;
  labels: string[];
  episodes: { n: number; label: string; watched: boolean }[];
};
export type TrackPosition = { id: string; index: number };

export type TracksMessage = {
  type: 'tracks';
  newsId: string | null;
  tracks: Track[];
  active: TrackPosition;
  /** The site had no saved episode for this title. */
  fresh: boolean;
};

export type ControlsMessage = PlaybackMessage | TracksMessage | { type: 'slept' };

const STATES = new Set<unknown>(['idle', 'ad', 'playing', 'paused', 'ended']);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function parseTrack(raw: unknown): Track | null {
  if (!isObject(raw) || typeof raw.id !== 'string') return null;
  if (!Array.isArray(raw.labels) || !Array.isArray(raw.episodes)) return null;
  return {
    id: raw.id,
    labels: raw.labels.filter((l): l is string => typeof l === 'string'),
    episodes: raw.episodes.filter(isObject).map((e) => ({
      n: isNumber(e.n) ? e.n : 0,
      label: typeof e.label === 'string' ? e.label : '',
      watched: e.watched === true,
    })),
  };
}

/** A message from PLAYER_CONTROLS_JS, or null for anything else. */
export function parseControlsMessage(raw: string): ControlsMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data)) return null;
  const newsId = typeof data.newsId === 'string' ? data.newsId : null;
  if (data.type === 'slept') return { type: 'slept' };
  if (data.type === 'playback') {
    const { episode, state, time, duration, speed } = data;
    if (!STATES.has(state)) return null;
    if (!isNumber(episode) || !isNumber(time) || !isNumber(duration) || !isNumber(speed)) return null;
    return {
      type: 'playback',
      newsId,
      episode,
      state: state as PlaybackState,
      time,
      duration,
      speed,
      supported: data.supported === true,
    };
  }
  if (data.type === 'tracks') {
    const { tracks, active } = data;
    if (!Array.isArray(tracks) || !isObject(active)) return null;
    if (typeof active.id !== 'string' || !isNumber(active.index)) return null;
    return {
      type: 'tracks',
      newsId,
      tracks: tracks.map(parseTrack).filter((t): t is Track => t != null),
      active: { id: active.id, index: active.index },
      fresh: data.fresh === true,
    };
  }
  return null;
}

type PlayerCommand =
  | ['seekBy', number]
  | ['setSpeed', number]
  | ['pause']
  | ['stopAtEnd', boolean]
  | ['select', string, number, boolean]
  | ['expand', boolean];

/** JavaScript that runs a command in the page; does nothing on pages without the script. */
export function playerCommand(...[name, ...args]: PlayerCommand): string {
  return `window.__atpPlayer && window.__atpPlayer.${name}(${args
    .map((arg) => JSON.stringify(arg))
    .join(', ')}); true;`;
}
