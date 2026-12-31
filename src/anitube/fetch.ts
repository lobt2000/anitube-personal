import { createHold } from '../lib/hold';
import { createThrottledFetcher } from '../net/throttledFetch';
import { MIN_REQUEST_GAP_MS, SITE_ORIGIN, USER_AGENT } from './constants';
import { hasNextListPage, listPageUrl } from './lists';
import { parseMyListResponse, type MyListResult } from './myLists';
import { parsePlaylist, parsePlaylistSource, type PlaylistTrack } from './playlist';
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
 * The 2 s gap AniTube asked for stays well under it.
 */
const anitubeFetch = createThrottledFetcher({
  minGapMs: MIN_REQUEST_GAP_MS,
  waitBeforeRequest: playerHold.whenFree,
  headers: {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
  },
});

/** `urgent`: the user is waiting for it, so it goes before the update scan's requests. */
type Priority = { urgent?: boolean };

async function fetchText(url: string, { urgent }: Priority = {}): Promise<string> {
  const response = await anitubeFetch(url, { urgent });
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
  return { items: parseSearchResults(html), hasNext: hasNextListPage(html, page) };
}

export async function fetchAnimeMetadata(url: string, priority?: Priority): Promise<ParsedAnime> {
  const normalized = normalizeAnimeUrl(url);
  const html = await fetchText(normalized, priority);
  return parseAnimePage(html, normalized);
}

/**
 * Dubs, players and episodes of a title, for the app's own player page. Two requests, as
 * on the site: the title's page, then its list, which needs the page's session.
 */
export async function fetchPlaylist(url: string, priority?: Priority): Promise<PlaylistTrack[]> {
  const pageUrl = normalizeAnimeUrl(url);
  const source = parsePlaylistSource(await fetchText(pageUrl, priority));
  if (!source) return [];
  const { newsId, field, hash } = source;
  const response = await anitubeFetch(
    `${SITE_ORIGIN}/engine/ajax/playlists.php?news_id=${newsId}&xfield=${field}&user_hash=${hash}`,
    {
      ...priority,
      headers: {
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: pageUrl,
      },
    },
  );
  return parsePlaylist(await response.text());
}

/** `urgent`: the user waits for it, so it goes ahead of the update scan. */
export async function searchAnime(
  query: string,
  { urgent = true }: { urgent?: boolean } = {},
): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `${SITE_ORIGIN}/index.php?do=search&subaction=search&from_page=0&story=${encodeURIComponent(q)}`;
  const html = await fetchText(url, { urgent });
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
