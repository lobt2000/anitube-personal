import { LIST_DEFS, normalizeUsername } from './lists';
import type { SearchResult, TitleStatus } from '../db/types';

export type ImportPhase = 'idle' | 'login' | 'importing' | 'done';

/** One AniTube list being imported, page by page. */
export type ImportJob = {
  path: string;
  status: TitleStatus;
  label: string;
  favorite: boolean;
  page: number;
  /** Grows as pages tell more. */
  maxPage: number;
  /** From the page's «Знайдено: N»; 0 when it doesn't say. */
  totalCount: number;
  /** URLs already imported in this list job (detect stuck pagination) */
  seenUrls: Set<string>;
  /** Retries when WebView stayed on the wrong page */
  wrongPageRetries: number;
};

/** AniTube list pages typically show ~11 titles. Full page ⇒ try next. */
const PAGE_SIZE = 11;
const FULL_PAGE_MIN = 8;
const HARD_PAGE_CAP = 120;

/** What SCRAPE_JS reports about the page that is open. */
export type ScrapedPage = {
  type: 'page';
  href?: string;
  path?: string;
  title?: string;
  items?: SearchResult[];
  maxPage?: number;
  currentPage?: number;
  hasNext?: boolean;
  totalCount?: number | null;
  mylists?: string | null;
  profileHref?: string | null;
  loggedIn?: boolean;
};

export type ScrapeMessage = ScrapedPage | { type: 'error'; message?: string };

/** Scrape list items inside WebView — do NOT send full HTML (message size limit). */
export const SCRAPE_JS = `
(function() {
  try {
    function abs(u) {
      if (!u) return null;
      try { return new URL(u, location.origin).href; } catch (e) { return u; }
    }
    function looksLikeTitle(name) {
      if (!name || name.length < 2) return false;
      var compact = name.replace(/\\s+/g, '');
      if (/^(озв\\+суб|озвучення|субтитри|суб|озв|d\\+s)$/i.test(compact)) return false;
      if (/^додано\\b/i.test(name)) return false;
      return true;
    }
    function pickName(el) {
      var h2 = el.querySelector('h2');
      if (h2) {
        var t = (h2.textContent || '').replace(/\\s+/g, ' ').trim();
        if (looksLikeTitle(t)) return t;
      }
      var titled = el.querySelector('a[title*="Перегляд"]');
      if (titled) {
        var fromAttr = (titled.getAttribute('title') || '').replace(/^Перегляд:\\s*/i, '').trim();
        if (looksLikeTitle(fromAttr)) return fromAttr;
      }
      var img = el.querySelector('img[alt]');
      if (img) {
        var alt = (img.getAttribute('alt') || '').trim();
        if (looksLikeTitle(alt)) return alt;
      }
      var links = el.querySelectorAll('a[href*=".html"]');
      for (var i = 0; i < links.length; i++) {
        var n = (links[i].textContent || '').replace(/\\s+/g, ' ').trim();
        if (looksLikeTitle(n) && n.length < 180) return n;
      }
      return '';
    }
    const items = [];
    const nodes = document.querySelectorAll('article.story, #dle-content article, .box.story, article');
    nodes.forEach(function(el) {
      const a = el.querySelector('a.short-title[title], h2 a[href], a[href*=".html"]');
      if (!a || !a.href) return;
      if (!/anitube\\.in\\.ua\\/\\d+-/i.test(a.href) && !/\\/\\d+-[^/]+\\.html/i.test(a.href)) return;
      const name = pickName(el);
      if (!name) return;
      const img = el.querySelector('img[data-src], .story_post img, .story_c_l img, img');
      const poster = img ? (img.getAttribute('data-src') || img.getAttribute('src')) : null;
      const blockText = el.innerText || el.textContent || '';
      let episodesCurrent = null, episodesTotal = null;
      const em = blockText.match(/Серій:\\s*(\\d+)\\s*з\\s*(\\d+)/i) || blockText.match(/Серій:\\s*(\\d+)/i);
      if (em) {
        episodesCurrent = parseInt(em[1], 10);
        if (em[2]) episodesTotal = parseInt(em[2], 10);
      }
      // The mobile card has the count on the poster: «23 з 24».
      const badge = el.querySelector('.up-series');
      const bm = !em && badge ? (badge.textContent || '').match(/(\\d+)(?:\\s*з\\s*(\\d+))?/i) : null;
      if (bm) {
        episodesCurrent = parseInt(bm[1], 10);
        if (bm[2]) episodesTotal = parseInt(bm[2], 10);
      }
      const genres = [];
      const cat = blockText.match(/Категорія:\\s*([^\\n]+)/i) || blockText.match(/Жанр:\\s*([^\\n]+)/i);
      if (cat) {
        cat[1].split(',').forEach(function(g) {
          const t = g.trim();
          if (t) genres.push(t);
        });
      }
      items.push({
        url: abs(a.href),
        name: name,
        posterUrl: abs(poster),
        episodesCurrent: episodesCurrent,
        episodesTotal: episodesTotal,
        genres: genres
      });
    });

    const seen = {};
    const uniq = [];
    items.forEach(function(it) {
      if (!it.url || seen[it.url]) return;
      seen[it.url] = 1;
      uniq.push(it);
    });

    let maxPage = 1;
    let currentPage = 1;
    let hasNext = false;
    const naviPages = document.querySelector('div.navigation span.navi_pages, span.navi_pages');
    const navRoot = document.querySelector('div.navigation') || naviPages;
    if (naviPages) {
      Array.from(naviPages.querySelectorAll('a, span')).forEach(function(el) {
        const txt = (el.textContent || '').trim();
        const n = parseInt(txt, 10);
        if (!isNaN(n) && n > maxPage) maxPage = n;
        if (el.tagName === 'SPAN' && !isNaN(n) && !el.querySelector('a')) {
          currentPage = n;
        }
        if (el.tagName === 'A') {
          const hm = (el.getAttribute('href') || '').match(/page\\/(\\d+)/i);
          if (hm) {
            const pn = parseInt(hm[1], 10);
            if (pn > maxPage) maxPage = pn;
          }
        }
      });
    }
    if (navRoot) {
      Array.from(navRoot.querySelectorAll('a')).forEach(function(a) {
        const label = (a.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        if (label.indexOf('наступна') !== -1 || label.indexOf('next') !== -1) {
          hasNext = true;
          const hm = (a.getAttribute('href') || '').match(/page\\/(\\d+)/i);
          if (hm) {
            const pn = parseInt(hm[1], 10);
            if (pn > maxPage) maxPage = pn;
          }
        }
      });
    }
    const urlPage = (location.pathname.match(/\\/page\\/(\\d+)/i) || [])[1];
    if (urlPage) currentPage = parseInt(urlPage, 10) || currentPage;
    else if (!/\\/page\\/\\d+/i.test(location.pathname)) currentPage = 1;
    if (hasNext && maxPage <= currentPage) maxPage = currentPage + 1;

    let totalCount = null;
    const bodyText = document.body ? (document.body.innerText || '') : '';
    const cm = bodyText.match(/Знайдено\\s*:?\\s*(\\d+)/i)
      || bodyText.match(/Всього\\s*:?\\s*(\\d+)/i);
    if (cm) totalCount = parseInt(cm[1], 10);

    // Own profile link: look near the logout link first (comments contain other users' links).
    var profileHref = null;
    try {
      var logout = document.querySelector('a[href*="logout"]');
      var scope = logout;
      for (var up = 0; up < 4 && scope && !profileHref; up++) {
        scope = scope.parentElement;
        if (!scope) break;
        var own = scope.querySelector('a[href*="/user/"]');
        if (own) profileHref = own.getAttribute('href');
      }
      if (!profileHref) {
        var panel = document.querySelector('.log_links a[href*="/user/"], .login_block a[href*="/user/"], .loginbox a[href*="/user/"]');
        if (panel) profileHref = panel.getAttribute('href');
      }
    } catch (e) {}

    var mylists = null;
    try {
      if (typeof MyLists !== 'undefined' && MyLists) {
        mylists = MyLists.mylists || MyLists.lists || null;
      }
    } catch (e) {}

    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'page',
      href: location.href,
      path: location.pathname,
      title: document.title || '',
      items: uniq,
      articles: uniq.length,
      maxPage: maxPage,
      currentPage: currentPage,
      hasNext: hasNext,
      totalCount: totalCount,
      mylists: mylists,
      profileHref: profileHref,
      loggedIn: !!(document.querySelector('a[href*=\"logout\"], a[href*=\"action=logout\"]') || Array.from(document.querySelectorAll('a, button')).some(function(el) { return /^\\s*(вийти|вихід)\\s*$/i.test(el.textContent || ''); }))
    }));
  } catch (e) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', message: String(e) }));
  }
  true;
})();
`;

export function pageFromPath(pathnameOrHref: string | undefined, fallback = 1): number {
  if (!pathnameOrHref) return fallback;
  const m = pathnameOrHref.match(/\/page\/(\d+)/i);
  return m ? parseInt(m[1], 10) || fallback : 1;
}

/** Only titles of AniTube: the page that was open may have been any other. */
export function isTitleItem(item: Partial<SearchResult> | null | undefined): item is SearchResult {
  return (
    typeof item?.name === 'string' &&
    item.name !== '' &&
    typeof item.url === 'string' &&
    /^https:\/\/(www\.)?anitube\.in\.ua\/\d+-/i.test(item.url)
  );
}

/** How far the list goes, by everything this page and the earlier ones say. */
export function notePageCount(job: ImportJob, page: ScrapedPage): void {
  if (page.totalCount && page.totalCount > 0) job.totalCount = page.totalCount;
  job.maxPage = Math.max(
    page.maxPage || 1,
    job.maxPage,
    hasFollowingPage(page) ? job.page + 1 : 1,
    Math.ceil(job.totalCount / PAGE_SIZE),
  );
}

/** A «next» link, or a page so full that there is probably one more. */
function hasFollowingPage(page: ScrapedPage): boolean {
  return Boolean(page.hasNext) || (page.items?.length ?? 0) >= FULL_PAGE_MIN;
}

/** Whether to open the next page. `newOnPage`: titles this list has not shown before. */
export function shouldContinue(job: ImportJob, page: ScrapedPage, newOnPage: number): boolean {
  // An empty page, or the last one again.
  if (newOnPage === 0) return false;
  if (job.totalCount && job.seenUrls.size >= job.totalCount) return false;
  return job.page < HARD_PAGE_CAP && (hasFollowingPage(page) || job.page < job.maxPage);
}

export function buildImportQueue(username: string): ImportJob[] {
  if (!normalizeUsername(username)) return [];
  const job = (path: string, status: TitleStatus, label: string, favorite = false): ImportJob => ({
    path,
    status,
    label,
    favorite,
    page: 1,
    maxPage: 1,
    totalCount: 0,
    seenUrls: new Set(),
    wrongPageRetries: 0,
  });
  return [
    ...LIST_DEFS.map((list) => job(list.path, list.status, list.label)),
    // ★ on top of the list a title is in; one that is in none goes to «Переглядаю».
    job('favorites', 'watching', 'Улюблені', true),
  ];
}
