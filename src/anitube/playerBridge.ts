/**
 * Page script for the in-app player. The video itself plays in a cross-origin
 * iframe, but AniTube's own episode list lives in the page: its player marks an
 * episode «watched» (`.playlists-view.watched`) after 85% of it, and restores the
 * marks of episodes watched before in this WebView. Progress saved on the account
 * (any device) shows as a bar on the last episode played
 * (`.ep-progress-bar[data-pct]`), which counts from the same 85%. The script
 * reports the highest watched episode, with the page's news id so a different
 * title opened inside the player is never confused with the tracked one.
 *
 * It also reports fullscreen in and out: when the iframe's video goes
 * fullscreen, the page gets `fullscreenchange` too (its iframe element becomes
 * the page's fullscreen element), so the app can turn the screen to landscape.
 * Leaving fullscreen puts the page back where it was (it jumps to the top
 * otherwise), unless the user touches the screen meanwhile.
 *
 * On the app's own page the player's fullscreen button works as the app's: the player's
 * own fullscreen would cover the app's buttons and, once left, only uncover the app's. So
 * it is closed right away and the app is asked to switch (see playerShell.ts for the
 * players that can't take this).
 *
 * And it reports the page's own HTTP error. The WebView's onHttpError can't be used:
 * it also fires for link prefetches, which Cloudflare refuses with a 503 while the
 * open page is fine. A Cloudflare check is left alone, so the user can pass it.
 */
export const PLAYER_BRIDGE_JS = String.raw`
(function () {
  if (window.__atpBridge) return;
  window.__atpBridge = true;
  function post(message) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
  }
  var nav = performance.getEntriesByType('navigation')[0];
  if (nav && nav.responseStatus >= 400 && !window._cf_chl_opt) {
    post({ type: 'httpError', status: nav.responseStatus });
  }

  var newsId = (location.pathname.match(/\/(\d+)-[^\/]+\.html/) || [])[1] || null;

  // "5 серія" is the text of the list item itself, as the site reads it.
  function episodeOf(li) {
    var text = '';
    for (var node = li.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3) text += node.textContent;
    }
    var m = text.trim().match(/^(\d+)\s*серія/i);
    return m ? parseInt(m[1], 10) : 0;
  }

  // The site's own threshold for «watched» (PL_WATCHED_PART = 0.85).
  var WATCHED_PCT = 85;
  var lastWatched = 0;
  function reportWatched() {
    if (!newsId) return;
    var max = 0;
    function count(el) {
      var li = el.closest('li');
      var n = li ? episodeOf(li) : 0;
      if (n > max) max = n;
    }
    var marks = document.querySelectorAll('.playlists-videos li[data-file] .playlists-view.watched');
    for (var i = 0; i < marks.length; i++) count(marks[i]);
    var bars = document.querySelectorAll('.playlists-videos li[data-file] .ep-progress-bar[data-pct]');
    for (var j = 0; j < bars.length; j++) {
      if (parseFloat(bars[j].getAttribute('data-pct')) >= WATCHED_PCT) count(bars[j]);
    }
    if (max > lastWatched) {
      lastWatched = max;
      post({ type: 'watched', newsId: newsId, episode: max });
    }
  }

  var timer = null;
  var root = document.querySelector('.playlists-ajax') || document.body;
  if (root && window.MutationObserver) {
    new MutationObserver(function () {
      if (timer) return;
      timer = setTimeout(function () { timer = null; reportWatched(); }, 400);
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-pct'] });
  }
  reportWatched();

  function inFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  // Where the user left the page; the page moving under a fullscreen video, or
  // while it is put back, is not the user.
  var pageY = window.scrollY || 0;
  var restoring = [];
  window.addEventListener('scroll', function () {
    if (!inFullscreen() && !restoring.length) pageY = window.scrollY;
  }, { passive: true });
  function stopRestoring() {
    for (var i = 0; i < restoring.length; i++) clearTimeout(restoring[i]);
    restoring = [];
  }
  window.addEventListener('touchstart', stopRestoring, { passive: true });
  // Again after the app has turned the screen back to portrait.
  function restoreScroll(y) {
    stopRestoring();
    [0, 300, 1000].forEach(function (delay, i, all) {
      restoring.push(setTimeout(function () {
        window.scrollTo(0, y);
        if (i === all.length - 1) restoring = [];
      }, delay));
    });
  }

  var lastFullscreen = false;
  var handingOver = false;
  var fullscreenFromY = 0;
  function reportFullscreen() {
    var on = inFullscreen();
    if (on === lastFullscreen) return;
    lastFullscreen = on;
    if (on && window.__atpStart) {
      handingOver = true;
      var left = (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      if (left && left.catch) left.catch(function () {
        handingOver = false;
        post({ type: 'fullscreen', on: true });
      });
      return;
    }
    if (handingOver) {
      handingOver = false;
      post({ type: 'toggleFullscreen' });
      return;
    }
    if (on) {
      stopRestoring();
      fullscreenFromY = pageY;
    } else {
      restoreScroll(fullscreenFromY);
    }
    post({ type: 'fullscreen', on: on });
  }
  document.addEventListener('fullscreenchange', reportFullscreen);
  document.addEventListener('webkitfullscreenchange', reportFullscreen);
})();
true;
`;

export type WatchedMessage = { type: 'watched'; newsId: string; episode: number };
export type PlayerMessage =
  | WatchedMessage
  | { type: 'fullscreen'; on: boolean }
  /** The player's fullscreen button, where the app's own full screen is used instead. */
  | { type: 'toggleFullscreen' }
  | { type: 'httpError'; status: number };

/** A message from PLAYER_BRIDGE_JS, or null for anything else. */
export function parsePlayerMessage(raw: string): PlayerMessage | null {
  let data: { type?: unknown; newsId?: unknown; episode?: unknown; on?: unknown; status?: unknown };
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    data.type === 'watched' &&
    typeof data.newsId === 'string' &&
    typeof data.episode === 'number' &&
    Number.isInteger(data.episode)
  ) {
    return { type: 'watched', newsId: data.newsId, episode: data.episode };
  }
  if (data.type === 'fullscreen' && typeof data.on === 'boolean') {
    return { type: 'fullscreen', on: data.on };
  }
  if (data.type === 'toggleFullscreen') return { type: 'toggleFullscreen' };
  if (data.type === 'httpError' && typeof data.status === 'number') {
    return { type: 'httpError', status: data.status };
  }
  return null;
}

/**
 * The episode to record from the site's marks, or null to leave progress alone:
 * only for the open title, and only forward (the user may have set it by hand).
 */
export function progressFromSite(
  message: WatchedMessage,
  newsId: string | null,
  watchedEpisode: number,
): number | null {
  if (!newsId || message.newsId !== newsId) return null;
  return message.episode > watchedEpisode ? message.episode : null;
}
