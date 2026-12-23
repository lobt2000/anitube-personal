import { createThrottledFetcher } from '../net/throttledFetch';
import { SITE_ORIGIN, USER_AGENT } from './constants';
import {
  animeListPageUrl,
  normalizeAnimeUrl,
  parseAnimePage,
  parseCatalogResults,
  parseMaxListPage,
  parseSearchResults,
} from './parser';
import type { CatalogEntry, ParsedAnime, SearchResult } from '../db/types';

/** Shared across the app: AniTube rate-limits aggressive scraping (HTTP 429). */
const anitubeFetch = createThrottledFetcher({
  minGapMs: 700,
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
