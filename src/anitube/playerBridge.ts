/**
 * Page script for the in-app player. The video itself plays in a cross-origin
 * iframe, but AniTube's own episode list lives in the page: its player marks an
 * episode «watched» (`.playlists-view.watched`) after 85% of it, and restores the
 * marks of episodes watched before. The script reports the highest marked
 * episode, with the page's news id so a different title opened inside the
 * player is never confused with the tracked one.
 *
 * It also reports fullscreen in and out: when the iframe's video goes
 * fullscreen, the page gets `fullscreenchange` too (its iframe element becomes
 * the page's fullscreen element), so the app can turn the screen to landscape.
 */
export const PLAYER_BRIDGE_JS = String.raw`
(function () {
  if (window.__atpBridge) return;
  window.__atpBridge = true;
  function post(message) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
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

  var lastWatched = 0;
  function reportWatched() {
    if (!newsId) return;
    var max = 0;
    var marks = document.querySelectorAll('.playlists-videos li[data-file] .playlists-view.watched');
    for (var i = 0; i < marks.length; i++) {
      var li = marks[i].closest('li');
      var n = li ? episodeOf(li) : 0;
      if (n > max) max = n;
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
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  }
  reportWatched();

  var lastFullscreen = false;
  function reportFullscreen() {
    var on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (on === lastFullscreen) return;
    lastFullscreen = on;
    post({ type: 'fullscreen', on: on });
  }
  document.addEventListener('fullscreenchange', reportFullscreen);
  document.addEventListener('webkitfullscreenchange', reportFullscreen);
})();
true;
`;

export type WatchedMessage = { type: 'watched'; newsId: string; episode: number };
export type PlayerMessage = WatchedMessage | { type: 'fullscreen'; on: boolean };

/** A message from PLAYER_BRIDGE_JS, or null for anything else. */
export function parsePlayerMessage(raw: string): PlayerMessage | null {
  let data: { type?: unknown; newsId?: unknown; episode?: unknown; on?: unknown };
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
