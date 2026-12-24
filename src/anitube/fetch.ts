import { createHold } from '../lib/hold';
import { createThrottledFetcher } from '../net/throttledFetch';
import { SITE_ORIGIN, USER_AGENT } from './constants';
import { hasNextListPage, listPageUrl, parseListPage } from './lists';
import { parseMyListResponse, type MyListResult } from './myLists';
import {
  animeListPageUrl,
  normalizeAnimeUrl,
  parseAnimePage,
  parseCatalogResults,
  parseMaxListPage,
  parseSearchResults,
} from './parser';
import type { CatalogEntry, ParsedAnime, SearchResult } from '../db/types';

/** While held (the player is open), app requests to AniTube wait. */
const playerHold = createHold();

/**
 * Pause the app's own AniTube requests (update scan, catalog sync) so the
 * player gets the whole rate-limit budget. Returns the release function.
 */
export function holdSiteRequests(): () => void {
  return playerHold.acquire();
}

/**
 * Shared across the app. AniTube's Cloudflare rule blocks the whole IP for 10 s
 * (HTTP 429, error 1015) after about 12 requests in 10 s, player page included.
 * A 1.5 s gap stays well under it and leaves room for the WebView's own requests.
 */
const anitubeFetch = createThrottledFetcher({
  minGapMs: 1500,
  waitBeforeRequest: playerHold.whenFree,
  headers: {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
  },
});

async function fetchText(url: string): Promise<string> {
  const response = await anitubeFetch(url);
  return response.text();
}

/**
 * Put a title into one of the user's AniTube lists, the way the site's own
 * list button does. Uses the AniTube login from the in-app browser: on Android
 * the app's requests share its cookies.
 */
export async function postMyListStatus(newsId: string, statusId: string): Promise<MyListResult> {
  const response = await anitubeFetch(`${SITE_ORIGIN}/mylists/`, {
    method: 'POST',
    body: `news_id=${encodeURIComponent(newsId)}&status_id=${encodeURIComponent(statusId)}`,
    headers: {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: SITE_ORIGIN,
      Referer: `${SITE_ORIGIN}/`,
    },
  });
  return parseMyListResponse(await response.text());
}

/** One page of the user's AniTube list (needs the AniTube login, see postMyListStatus). */
export async function fetchMyListPage(
  username: string,
  path: string,
  page: number,
): Promise<{ items: SearchResult[]; hasNext: boolean }> {
  const html = await fetchText(listPageUrl(username, path, page));
  return { items: parseListPage(html), hasNext: hasNextListPage(html, page) };
}

export async function fetchAnimeMetadata(url: string): Promise<ParsedAnime> {
  const normalized = normalizeAnimeUrl(url);
  const html = await fetchText(normalized);
  return parseAnimePage(html, normalized);
}

export async function searchAnime(query: string): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `${SITE_ORIGIN}/index.php?do=search&subaction=search&from_page=0&story=${encodeURIComponent(q)}`;
  const html = await fetchText(url);
  return parseSearchResults(html);
}

export async function fetchCatalogPage(page: number): Promise<{
  entries: CatalogEntry[];
  maxPage: number;
}> {
  const html = await fetchText(animeListPageUrl(page));
  return {
    entries: parseCatalogResults(html),
    maxPage: parseMaxListPage(html),
  };
}
