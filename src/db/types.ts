import type { DubCount } from '../lib/tracks';

export type TitleStatus =
  | 'watching'
  | 'planned'
  | 'completed'
  | 'on_hold'
  | 'dropped'
  // legacy values kept for older rows
  | 'ongoing'
  | 'finished';

export type HistoryEvent = 'opened' | 'watched';

export interface TitleRow {
  id: number;
  anitube_url: string;
  news_id: string | null;
  name: string;
  poster_url: string | null;
  genres_json: string;
  episodes_current: number;
  episodes_total: number | null;
  last_checked_at: string | null;
  last_notified_episodes: number;
  last_seen_episodes: number;
  status: TitleStatus;
  is_favorite: number;
  has_unread: number;
  created_at: string;
  watched_episode: number;
  notify_muted: number;
  last_opened_at: string | null;
  last_episode_at: string | null;
  /** Last time the update scan read the title's own page (not just a list page). */
  last_full_check_at: string | null;
  /** The dub and player last watched, as the site's tab labels (JSON; see lib/tracks). */
  track_json: string | null;
  /** Episodes that dub has; 0 = not known. */
  dub_episodes: number;
  /** Where the video was left: episode, second. */
  play_episode: number;
  play_time: number;
}

export interface HistoryRow {
  id: number;
  title_id: number;
  event: HistoryEvent;
  at: string;
  note: string | null;
}

export interface SimilarRow {
  id: number;
  from_title_id: number;
  related_url: string;
  related_name: string;
  related_poster: string | null;
}

export interface ParsedAnime {
  url: string;
  newsId: string | null;
  name: string;
  posterUrl: string | null;
  genres: string[];
  episodesCurrent: number;
  episodesTotal: number | null;
  /** Episodes per dub team, when the page says. */
  dubs: DubCount[];
  similar: { url: string; name: string; posterUrl: string | null }[];
}

export interface SearchResult {
  url: string;
  name: string;
  posterUrl: string | null;
  episodesCurrent: number | null;
  episodesTotal: number | null;
  genres: string[];
}

export type CatalogCompletion = 'complete' | 'ongoing' | 'unknown';

/** Full AniTube catalog entry (list-page fields). Separate from user `titles`. */
export interface CatalogEntry {
  newsId: string | null;
  url: string;
  name: string;
  posterUrl: string | null;
  year: number | null;
  episodesCurrent: number;
  episodesTotal: number | null;
  completion: CatalogCompletion;
  categories: string[];
  translations: string[];
  voiceActors: string[];
  rating: number | null;
  ratingCount: number | null;
  description: string | null;
  ageRating: string | null;
  animeType: string | null;
  dubSubLabel: string | null;
  lastListNote: string | null;
  scrapedAt: string;
}

/** What recommendations need to know about a catalog title. */
export type CatalogSummary = Pick<
  CatalogEntry,
  | 'url'
  | 'name'
  | 'posterUrl'
  | 'year'
  | 'completion'
  | 'categories'
  | 'translations'
  | 'rating'
  | 'ratingCount'
  | 'animeType'
>;

export interface CatalogRow {
  id: number;
  news_id: string | null;
  anitube_url: string;
  name: string;
  poster_url: string | null;
  year: number | null;
  episodes_current: number;
  episodes_total: number | null;
  completion: CatalogCompletion;
  categories_json: string;
  translations_json: string;
  voice_actors_json: string;
  rating: number | null;
  rating_count: number | null;
  description: string | null;
  age_rating: string | null;
  anime_type: string | null;
  dub_sub_label: string | null;
  last_list_note: string | null;
  scraped_at: string;
}

export interface CatalogMeta {
  max_page: number;
  last_incremental_at: string | null;
  last_full_import_at: string | null;
  entry_count: number;
  catalog_version: string | null;
}

export type AniHubMatchConfidence = 'exact' | 'disambiguated';

export interface AniHubMapRow {
  anitube_url: string;
  anihub_id: number | null;
  mal_id: number | null;
  matched_name: string | null;
  confidence: AniHubMatchConfidence | null;
  description: string | null;
  banner_url: string | null;
  poster_url: string | null;
  genres_json: string | null;
  has_ukrainian_dub: number | null;
  meta_updated_at: string | null;
  last_attempt_at: string | null;
  updated_at: string;
}

/** Subset of AniHub `/anime` list/detail fields used by the app */
export interface AniHubListItem {
  id: number;
  mal_id: number | null;
  title_ukrainian: string | null;
  title_original: string | null;
  title_english: string | null;
  type: string | null;
  year: number | null;
  poster_url: string | null;
  banner_url: string | null;
  description: string | null;
  genres: string[];
  has_ukrainian_dub: boolean | null;
  episodes_count: number | null;
}

/** One slot from AniHub `GET /airing-schedule/` (flat). */
export interface AniHubAiringSlot {
  id: number;
  anihubId: number;
  episode: number;
  airingAtMs: number;
  isUpcoming: boolean;
  titleUkrainian: string | null;
  titleOriginal: string | null;
  titleEnglish: string | null;
}
