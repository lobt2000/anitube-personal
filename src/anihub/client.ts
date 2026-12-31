import { createThrottledFetcher } from '../net/throttledFetch';
import { API_ORIGIN, MIN_REQUEST_GAP_MS } from './constants';
import type { AniHubAiringSlot, AniHubListItem } from '../db/types';

const anihubFetch = createThrottledFetcher({
  minGapMs: MIN_REQUEST_GAP_MS,
  timeoutMs: 15_000,
  headers: {
    Accept: 'application/json',
    'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
  },
});

function asGenres(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(String).map((g) => g.trim()).filter(Boolean);
}

function asListItem(raw: Record<string, unknown>): AniHubListItem | null {
  const id = Number(raw.id);
  if (!Number.isFinite(id)) return null;
  const malRaw = raw.mal_id == null ? null : Number(raw.mal_id);
  return {
    id,
    mal_id: malRaw != null && Number.isFinite(malRaw) ? malRaw : null,
    title_ukrainian: raw.title_ukrainian != null ? String(raw.title_ukrainian) : null,
    title_original: raw.title_original != null ? String(raw.title_original) : null,
    title_english: raw.title_english != null ? String(raw.title_english) : null,
    type: raw.type != null ? String(raw.type) : null,
    year: raw.year == null ? null : Number(raw.year),
    poster_url: raw.poster_url != null ? String(raw.poster_url) : null,
    banner_url: raw.banner_url != null ? String(raw.banner_url) : null,
    description: raw.description != null ? String(raw.description) : null,
    genres: asGenres(raw.genres),
    has_ukrainian_dub:
      typeof raw.has_ukrainian_dub === 'boolean' ? raw.has_ukrainian_dub : null,
    episodes_count: raw.episodes_count == null ? null : Number(raw.episodes_count),
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await anihubFetch(url);
  return response.json();
}

export async function searchAnime(query: string, pageSize = 10): Promise<AniHubListItem[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `${API_ORIGIN}/anime?search=${encodeURIComponent(q)}&page_size=${pageSize}`;
  const data = (await fetchJson(url)) as { items?: unknown[] };
  if (!Array.isArray(data.items)) return [];
  return data.items
    .map((row) => asListItem(row as Record<string, unknown>))
    .filter((x): x is AniHubListItem => x != null);
}

export async function getAnime(id: number): Promise<AniHubListItem | null> {
  const data = (await fetchJson(`${API_ORIGIN}/anime/${id}`)) as Record<string, unknown>;
  return asListItem(data);
}

export async function getSimilar(id: number): Promise<AniHubListItem[]> {
  const data = await fetchJson(`${API_ORIGIN}/anime/${id}/similar`);
  if (!Array.isArray(data)) return [];
  return data
    .map((row) => asListItem(row as Record<string, unknown>))
    .filter((x): x is AniHubListItem => x != null);
}

function asAiringSlot(raw: Record<string, unknown>): AniHubAiringSlot | null {
  const id = Number(raw.id);
  const anime = raw.anime as Record<string, unknown> | undefined;
  const anihubId = Number(anime?.id);
  const episode = Number(raw.episode);
  const airingAtMs = raw.airing_at
    ? Date.parse(String(raw.airing_at))
    : Number(raw.airing_at_timestamp) * 1000;
  if (
    !Number.isFinite(id) ||
    !Number.isFinite(anihubId) ||
    !Number.isFinite(episode) ||
    !Number.isFinite(airingAtMs)
  ) {
    return null;
  }
  return {
    id,
    anihubId,
    episode,
    airingAtMs,
    isUpcoming: Boolean(raw.is_upcoming),
    titleUkrainian: anime?.title_ukrainian != null ? String(anime.title_ukrainian) : null,
    titleOriginal: anime?.title_original != null ? String(anime.title_original) : null,
    titleEnglish: anime?.title_english != null ? String(anime.title_english) : null,
  };
}

/** Airing window: default API window is now → +14 days. Trailing slash required. */
export async function getAiringSchedule(options?: {
  onlyUkrainian?: boolean;
  startSec?: number;
  endSec?: number;
}): Promise<AniHubAiringSlot[]> {
  const params = new URLSearchParams({
    group_by: 'flat',
    only_ukrainian: String(options?.onlyUkrainian ?? true),
  });
  if (options?.startSec != null) params.set('start', String(options.startSec));
  if (options?.endSec != null) params.set('end', String(options.endSec));
  const data = (await fetchJson(
    `${API_ORIGIN}/airing-schedule/?${params.toString()}`,
  )) as { results?: unknown[] };
  if (!Array.isArray(data.results)) return [];
  return data.results
    .map((row) => asAiringSlot(row as Record<string, unknown>))
    .filter((x): x is AniHubAiringSlot => x != null);
}
