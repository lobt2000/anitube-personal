import { SITE_ORIGIN } from './constants';
import { parseSearchResults } from './parser';
import type { SearchResult, TitleStatus } from '../db/types';

/** AniTube mylists path segment → app status */
export const LIST_DEFS = [
  { path: 'watch', status: 'watching' as TitleStatus, label: 'Переглядаю' },
  { path: 'will', status: 'planned' as TitleStatus, label: 'Заплановано' },
  { path: 'seen', status: 'completed' as TitleStatus, label: 'Переглянуто' },
  { path: 'poned', status: 'on_hold' as TitleStatus, label: 'Відкладено' },
  { path: 'aband', status: 'dropped' as TitleStatus, label: 'Покинуто' },
] as const;

export const STATUS_LABELS: Record<TitleStatus, string> = {
  watching: 'Переглядаю',
  planned: 'Заплановано',
  completed: 'Переглянуто',
  on_hold: 'Відкладено',
  dropped: 'Покинуто',
  // legacy
  ongoing: 'Переглядаю',
  finished: 'Переглянуто',
};

/** decodeURIComponent that never throws; DLE encodes spaces in /user/ links as "+". */
function safeDecode(segment: string): string {
  const plusAsSpace = segment.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(plusAsSpace);
  } catch {
    return plusAsSpace;
  }
}

/** Nick from an AniTube URL: /user/NAME/ or /mylists/NAME/<list>/ (absolute or relative). */
export function usernameFromUrl(href: string): string | null {
  const m = href.match(/\/(?:user|mylists)\/([^/?#"']+)/i);
  if (!m) return null;
  const name = safeDecode(m[1]).trim();
  // DLE uses numeric placeholders / reserved words in some menus.
  if (!name || /^\d+$/.test(name) || /^(page|all)$/i.test(name)) return null;
  return name;
}

/**
 * Accept whatever the user pastes: "My_Nick", " @My.Nick ", "Мій нік",
 * "https://anitube.in.ua/user/My_Nick/", "anitube.in.ua/mylists/My%20Nick/watch/".
 * Any characters (underscores, dots, dashes, spaces, Cyrillic) are kept as-is.
 */
export function normalizeUsername(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/\/(user|mylists)\//i.test(trimmed)) {
    const fromUrl = usernameFromUrl(trimmed);
    if (fromUrl) return fromUrl;
  }
  return trimmed.replace(/^@+/, '').replace(/\s+/g, ' ').trim();
}

export function listPageUrl(username: string, path: string, page: number): string {
  const user = encodeURIComponent(normalizeUsername(username));
  if (path === 'favorites') {
    return page <= 1
      ? `${SITE_ORIGIN}/favorites/`
      : `${SITE_ORIGIN}/favorites/page/${page}/`;
  }
  return page <= 1
    ? `${SITE_ORIGIN}/mylists/${user}/${path}/`
    : `${SITE_ORIGIN}/mylists/${user}/${path}/page/${page}/`;
}

export function parseListPage(html: string): SearchResult[] {
  return parseSearchResults(html);
}

export function hasNextListPage(html: string, currentPage: number): boolean {
  if (/navigation/i.test(html) && new RegExp(`page/${currentPage + 1}`, 'i').test(html)) {
    return true;
  }
  // Ukrainian/Russian next markers often link to next page
  return /class="navigation"[\s\S]{0,800}page\/\d+/i.test(html)
    && new RegExp(`/${currentPage + 1}(/|"|\\?)`).test(html);
}

/** MyLists cookie/JS payload: "123/3|456/2" */
export function parseMyListsPayload(raw: string): { newsId: string; status: TitleStatus }[] {
  const mapStatus = (code: string): TitleStatus | null => {
    switch (code) {
      case '2':
        return 'planned';
      case '3':
        return 'watching';
      case '4':
        return 'completed';
      case '5':
        return 'on_hold';
      case '6':
        return 'dropped';
      default:
        return null;
    }
  };

  const out: { newsId: string; status: TitleStatus }[] = [];
  for (const item of raw.split('|')) {
    if (!item.trim()) continue;
    const [id, code] = item.split('/');
    const status = mapStatus(code);
    if (id && status) out.push({ newsId: id, status });
  }
  return out;
}

export function extractUsernameFromHtml(html: string): string | null {
  const alt = html.match(/class="log_links"[\s\S]{0,400}?<a[^>]+href="([^"]*\/user\/[^"]+)"/i);
  const fromLoginBlock = alt ? usernameFromUrl(alt[1]) : null;
  if (fromLoginBlock) return fromLoginBlock;

  for (const m of html.matchAll(/href="([^"]*\/user\/[^"]+)"/gi)) {
    const name = usernameFromUrl(m[1]);
    if (name) return name;
  }
  return null;
}

export function isLoggedInHtml(html: string): boolean {
  return /logout|вийти|action=logout|do=logout/i.test(html)
    || /\/user\/[^"']+/i.test(html) && !/Авторизація на сайті/i.test(html);
}