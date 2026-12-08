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

/** Minimum gap between AniTube HTML requests (shared across the app). */
const MIN_REQUEST_GAP_MS = 700;
const MAX_RETRIES = 3;

let lastRequestAt = 0;
let backoffUntil = 0;
let requestChain: Promise<void> = Promise.resolve();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const asInt = Number(header);
    if (Number.isFinite(asInt) && asInt >= 0) return Math.min(asInt * 1000, 30_000);
    const asDate = Date.parse(header);
    if (Number.isFinite(asDate)) return Math.min(Math.max(0, asDate - Date.now()), 30_000);
  }
  return Math.min(1000 * 2 ** attempt, 12_000);
}

async function waitForSlot(): Promise<void> {
  const run = async () => {
    const now = Date.now();
    const waitMs = Math.max(0, backoffUntil - now, lastRequestAt + MIN_REQUEST_GAP_MS - now);
    if (waitMs > 0) await sleep(waitMs);
    lastRequestAt = Date.now();
  };
  const next = requestChain.then(run, run);
  requestChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

async function fetchText(url: string): Promise<string> {
  let lastStatus = 0;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await waitForSlot();
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
      },
    });
    lastStatus = response.status;
    if (response.status === 429 || response.status === 503) {
      const pause = parseRetryAfterMs(response.headers.get('Retry-After'), attempt);
      backoffUntil = Date.now() + pause;
      if (attempt < MAX_RETRIES) continue;
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    return await response.text();
  }
  throw new Error(`HTTP ${lastStatus || 429} for ${url}`);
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
  html: string;
}> {
  const url = animeListPageUrl(page);
  const html = await fetchText(url);
  return {
    entries: parseCatalogResults(html),
    maxPage: parseMaxListPage(html),
    html,
  };
}