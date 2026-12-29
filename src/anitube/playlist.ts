import { SITE_ORIGIN } from './constants';
import { absolutizeUrl, decodeEntities, matchFirst, stripTags } from './html';
import type { Track } from './playerControls';

/** A dub in one player, with the address of the player's own page for every episode. */
export type PlaylistTrack = Omit<Track, 'episodes'> & {
  episodes: { n: number; label: string; url: string }[];
  /** Plays outside AniTube's page. */
  embeddable: boolean;
};

/**
 * Players that work on a page of the app. Moon plays there too, but reports to AniTube's
 * page only, so without that page there would be no progress, speed or seeking.
 */
const EMBEDDABLE_HOST = /(^|\.)(ashdi|tortuga|fenixplay)\.[a-z]+$/;

function isEmbeddable(url: string): boolean {
  const host = url.match(/^https:\/\/([a-z0-9.-]+)\//i)?.[1];
  return !!host && EMBEDDABLE_HOST.test(host.toLowerCase());
}

/** What a title's page says about its episode list, which the site loads separately. */
export function parsePlaylistSource(
  html: string,
): { newsId: string; field: string; hash: string } | null {
  const tag = html.match(/<div[^>]*class="[^"]*\bplaylists-ajax\b[^"]*"[^>]*>/)?.[0];
  if (!tag) return null;
  const newsId = matchFirst(tag, /data-news_id="(\d+)"/);
  const field = matchFirst(tag, /data-xfname="([\w-]+)"/);
  const hash = matchFirst(html, /dle_login_hash\s*=\s*['"](\w+)['"]/);
  return newsId && field && hash ? { newsId, field, hash } : null;
}

/** Dubs and episodes of the list; the ids are the page's own (see PLAYER_CONTROLS_JS). */
export function parsePlaylist(json: string): PlaylistTrack[] {
  let html: unknown;
  try {
    const data = JSON.parse(json) as { success?: unknown; response?: unknown } | null;
    html = data?.success ? data.response : null;
  } catch {
    return [];
  }
  if (typeof html !== 'string') return [];

  const names = new Map<string, string>();
  const tracks = new Map<string, PlaylistTrack>();
  for (const [, attrs, body] of html.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/g)) {
    const id = matchFirst(attrs, /data-id="([\d_]+)"/);
    if (!id) continue;
    const label = stripTags(body);
    const file = matchFirst(attrs, /data-file="([^"]*)"/);
    if (file == null) {
      names.set(id, label);
      continue;
    }
    const url = absolutizeUrl(decodeEntities(file).trim(), SITE_ORIGIN);
    let track = tracks.get(id);
    if (!track) {
      const parts = id.split('_');
      const labels = parts
        .slice(1)
        .map((_, level) => names.get(parts.slice(0, level + 2).join('_')))
        .filter((name): name is string => !!name);
      track = { id, labels, episodes: [], embeddable: true };
      tracks.set(id, track);
    }
    track.embeddable &&= isEmbeddable(url);
    track.episodes.push({ n: Number(label.match(/^(\d+)\s*серія/i)?.[1] ?? 0), label, url });
  }
  return [...tracks.values()];
}
