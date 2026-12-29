import type { TrackPosition } from './playerControls';
import type { PlaylistTrack } from './playlist';

/**
 * The app's own page around a player: the video over the whole WebView and nothing else.
 *
 * It keeps AniTube's names for the episode list and the player, so PLAYER_BRIDGE_JS and
 * PLAYER_CONTROLS_JS work here as they do on the site. What the site's own script does
 * there is done here: the «watched» mark after 85%, and the next episode after the end.
 *
 * The players get the app's own address as the page they are on, never AniTube's, and
 * show their ads as usual.
 */
const SHELL_ORIGIN = 'https://anitube-personal.invalid';

/** Page scripts read the title's news id from the address. */
export const shellUrl = (newsId: string) => `${SHELL_ORIGIN}/${newsId}-player.html`;

export type ShellStart = TrackPosition & {
  /** Seconds to continue from; 0 for the beginning. */
  resumeAt: number;
};

const SHELL_JS = String.raw`
(function () {
  var WATCHED_PART = 0.85;
  var NEXT_AFTER_S = 6;
  // A player that works says something as soon as it has loaded.
  var SILENT_AFTER_MS = 15000;

  // PLAYER_CONTROLS_JS: the app has already chosen what to open.
  window.__atpStart = { resumeAt: DATA.start.resumeAt };

  var root = document.querySelector('.playlists-ajax');
  var box = document.querySelector('.playlists-iframe');
  var lists = document.querySelector('.playlists-lists');
  var videos = document.querySelector('.playlists-videos');
  var frame = null, silent = null, countdown = null, duration = 0;

  function add(parent, tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  }

  var tabs = {};
  DATA.tracks.forEach(function (track) {
    var parts = track.id.split('_');
    track.labels.forEach(function (label, level) {
      while (lists.children.length <= level) add(lists, 'div', 'playlists-items');
      var id = parts.slice(0, level + 2).join('_');
      if (tabs[id]) return;
      tabs[id] = add(lists.children[level], 'li', '', label);
      tabs[id].setAttribute('data-id', id);
    });
    track.episodes.forEach(function (episode) {
      var li = add(videos, 'li', '', episode.label);
      li.setAttribute('data-id', track.id);
      li.setAttribute('data-file', episode.url);
      add(li, 'span', 'playlists-view' + (episode.watched ? ' watched' : ''));
    });
  });

  function itemsOf(id) {
    return Array.prototype.filter.call(videos.children, function (li) {
      return li.getAttribute('data-id') === id;
    });
  }
  function activeItem() { return videos.querySelector('li.active'); }

  function cancelNext() {
    clearInterval(countdown);
    var bar = root.querySelector('.next-episode-countdown');
    if (bar) bar.remove();
  }

  function load(li) {
    cancelNext();
    var old = activeItem();
    if (old) old.className = '';
    li.className = 'active pl-vis';
    var id = li.getAttribute('data-id');
    Object.keys(tabs).forEach(function (tab) {
      tabs[tab].className = (id + '_').indexOf(tab + '_') === 0 ? 'active' : '';
    });
    duration = 0;
    box.textContent = '';
    frame = document.createElement('iframe');
    frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture; accelerometer; gyroscope';
    frame.allowFullscreen = true;
    frame.src = li.getAttribute('data-file');
    box.appendChild(frame);
    clearTimeout(silent);
    silent = setTimeout(function () {
      try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'silent' })); } catch (e) {}
    }, SILENT_AFTER_MS);
  }

  videos.addEventListener('click', function (event) {
    var li = event.target.closest('li[data-file]');
    if (li) load(li);
  });

  function offerNext() {
    var li = activeItem();
    var list = itemsOf(li.getAttribute('data-id'));
    var index = list.indexOf(li) + 1;
    if (!list[index]) return;
    cancelNext();
    var left = NEXT_AFTER_S;
    function go() {
      cancelNext();
      window.__atpPlayer.select(list[index].getAttribute('data-id'), index, true);
    }
    var bar = add(root, 'div', 'next-episode-countdown');
    var text = add(bar, 'span', '', '');
    function show() { text.textContent = 'Далі ' + list[index].firstChild.textContent + ' · ' + left; }
    show();
    add(bar, 'button', '', 'Зараз').onclick = go;
    add(bar, 'button', 'cd-cancel', 'Скасувати').onclick = cancelNext;
    countdown = setInterval(function () {
      left -= 1;
      if (left > 0) show();
      else go();
    }, 1000);
  }

  window.addEventListener('message', function (event) {
    if (!frame || event.source !== frame.contentWindow) return;
    clearTimeout(silent);
    var d = event.data;
    if (!d || typeof d !== 'object') return;
    if (d.event === 'duration') duration = parseFloat(d.data || d.duration) || duration;
    if (d.event === 'time' || d.event === 'timeupdate') {
      duration = parseFloat(d.duration) || duration;
      var time = parseFloat(d.time || d.data || 0);
      if (duration > 0 && time / duration >= WATCHED_PART) {
        activeItem().querySelector('.playlists-view').className = 'playlists-view watched';
      }
    }
    if (d.event === 'end' || d.event === 'ended') offerNext();
  });

  load(itemsOf(DATA.start.id)[DATA.start.index]);
})();
`;

const SHELL_CSS = `
html,body{margin:0;height:100%;background:#000;overflow:hidden}
.playlists-lists,.playlists-videos{display:none}
.playlists-iframe,.playlists-iframe iframe{position:absolute;top:0;left:0;width:100%;height:100%;border:0}
.next-episode-countdown{position:fixed;z-index:2147483647;left:0;right:0;bottom:0;display:flex;align-items:center;
gap:8px;padding:8px 12px;background:rgba(15,20,25,.92);color:#fff;font:600 14px sans-serif}
.next-episode-countdown span{flex:1}
.next-episode-countdown button{min-height:40px;padding:0 14px;border:0;border-radius:10px;background:#2b3947;
color:#fff;font:inherit}
`;

/** Only what plays here; `watched` is the user's progress, for the marks. */
export function buildPlayerShell(
  tracks: PlaylistTrack[],
  start: ShellStart,
  watched: number,
): string {
  const data = {
    start,
    tracks: tracks
      .filter((t) => t.embeddable)
      .map(({ id, labels, episodes }) => ({
        id,
        labels,
        episodes: episodes.map((e) => ({ ...e, watched: e.n > 0 && e.n <= watched })),
      })),
  };
  // Nothing in the site's texts may end the script.
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><style>${SHELL_CSS}</style></head>
<body><div class="playlists-ajax"><div class="playlists-lists"></div><div class="playlists-iframe"></div>
<div class="playlists-videos"></div></div>
<script>var DATA=${json};${SHELL_JS}</script></body></html>`;
}

/** The player has not said a word since it was opened. */
export function isSilentMessage(raw: string): boolean {
  try {
    return (JSON.parse(raw) as { type?: unknown } | null)?.type === 'silent';
  } catch {
    return false;
  }
}
