import type {
  CatalogCompletion,
  CatalogEntry,
  ParsedAnime,
  SearchResult,
} from '../db/types';
import type { DubCount } from '../lib/tracks';
import { SITE_ORIGIN } from './constants';
import { absolutizeUrl, decodeEntities, matchAll, matchFirst, stripTags } from './html';

export function newsIdFromUrl(url: string): string | null {
  const m = url.match(/\/(\d+)-[^/]+\.html/);
  return m?.[1] ?? null;
}

/** A stored title's AniTube news id: the saved one, else read from its URL. */
export function titleNewsId(title: { news_id: string | null; anitube_url: string }): string | null {
  return title.news_id || newsIdFromUrl(title.anitube_url);
}

/** Badge text on list cards ("Озв+Суб", "Озвучення") — not an anime title. */
export function isPlaceholderTitle(name: string): boolean {
  const trimmed = name.replace(/\s+/g, ' ').trim();
  if (!trimmed) return true;
  const compact = trimmed.replace(/\s+/g, '');
  if (/^(озв\+суб|озвучення|субтитри|суб|озв|d\+s)$/i.test(compact)) return true;
  if (/^додано\b/i.test(trimmed)) return true;
  return false;
}

function cleanAnimeName(raw: string): string {
  return stripTags(raw)
    .replace(/^Аніме\s+/i, '')
    .replace(/\s*українською онлайн\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstRealName(candidates: (string | null | undefined)[]): string {
  for (const raw of candidates) {
    if (!raw) continue;
    const name = cleanAnimeName(raw);
    if (name && !isPlaceholderTitle(name)) return name;
  }
  return '';
}

function parseEpisodeText(text: string): { current: number; total: number | null } | null {
  const cleaned = stripTags(text);
  const range = cleaned.match(/(\d+)\s*з\s*(\d+)/i);
  if (range) return { current: Number(range[1]), total: Number(range[2]) };
  const single = cleaned.match(/(\d+)/);
  if (single) return { current: Number(single[1]), total: null };
  return null;
}

function parseEpisodes(html: string): { current: number; total: number | null } {
  const sources = [
    matchFirst(html, /<div class="up-series">\s*([^<]+)/i),
    matchFirst(html, /data-episode="([^"]+)"/i),
    matchFirst(html, /<strong>\s*Серій:\s*<\/strong>\s*([^<\n]+)/i),
    matchFirst(html, /<dt>\s*Серій:\s*<\/dt>\s*([^<\n]+)/i),
    matchFirst(html, /Кількість епізодів:\s*<\/span>\s*([^<]+)/i),
  ];
  for (const source of sources) {
    if (!source) continue;
    const parsed = parseEpisodeText(source);
    if (parsed && (parsed.current > 0 || parsed.total != null)) return parsed;
  }
  return { current: 0, total: null };
}

function deriveCompletion(
  current: number,
  total: number | null,
): CatalogCompletion {
  if (total != null && total > 0 && current >= total) return 'complete';
  if (total != null && total > 0 && current < total) return 'ongoing';
  return 'unknown';
}

function parseLinkedList(block: string): string[] {
  const linked = matchAll(block, /<a[^>]*>([^<]+)<\/a>/gi).map((g) =>
    decodeEntities(g.trim()),
  );
  if (linked.length) return [...new Set(linked.filter(Boolean))];
  return stripTags(block)
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
}

function parseSdLine(chunk: string, label: string): string | null {
  const re = new RegExp(
    `<div class="sd-line[^"]*"[^>]*>\\s*<span[^>]*>\\s*${label}\\s*:\\s*</span>\\s*([\\s\\S]*?)</div>`,
    'i',
  );
  return matchFirst(chunk, re);
}

function parseGenresFromFull(html: string): string[] {
  const genreBlock =
    // The mobile page, the one the app gets.
    matchFirst(html, /<span>\s*Жанри?:\s*<\/span>\s*<div class="anp-v[^"]*">([\s\S]*?)<\/div>/i) ??
    matchFirst(html, /<strong>\s*Жанр:\s*<\/strong>([\s\S]*?)(?:<hr|<div class="clr")/i) ??
    matchFirst(html, /<dt>\s*Категорія:\s*<\/dt>\s*([^<\n]+)/i) ??
    '';
  return parseLinkedList(genreBlock);
}

function parseSimilar(html: string): ParsedAnime['similar'] {
  const section = matchFirst(
    html,
    /СХОЖЕ[\s\S]*?АНІМЕ[\s\S]*?<ul class="portfolio_items">([\s\S]*?)<\/ul>/i,
  );
  if (!section) return [];

  const items: ParsedAnime['similar'] = [];
  const liRe = /<li>([\s\S]*?)<\/li>/gi;
  let li: RegExpExecArray | null;
  while ((li = liRe.exec(section)) !== null) {
    const chunk = li[1];
    const href =
      matchFirst(chunk, /<div class="text_content"><a href="([^"]+)"/i) ??
      matchFirst(chunk, /href="(https?:\/\/anitube\.in\.ua\/[^"]+\.html)"/i);
    const name = matchFirst(chunk, /<div class="text_content"><a[^>]*>([^<]+)<\/a>/i);
    const poster =
      matchFirst(chunk, /<img[^>]+data-src="([^"]+)"/i) ??
      matchFirst(chunk, /<img[^>]+src="([^"]+)"/i);
    if (href && name) {
      items.push({
        url: absolutizeUrl(href, SITE_ORIGIN),
        name: decodeEntities(name.trim()),
        posterUrl: poster ? absolutizeUrl(poster, SITE_ORIGIN) : null,
      });
    }
  }
  return items;
}

export function normalizeAnimeUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Empty URL');
  let url = trimmed;
  if (!/^https?:\/\//i.test(url)) {
    url = absolutizeUrl(url.startsWith('/') ? url : `/${url}`, SITE_ORIGIN);
  }
  // Android refuses plain http, and the site is on https anyway.
  const parsed = new URL(url.replace(/^http:/i, 'https:'));
  if (!/^(www\.)?anitube\.in\.ua$/.test(parsed.hostname)) {
    throw new Error('URL must be on anitube.in.ua');
  }
  parsed.hash = '';
  return parsed.toString();
}

/**
 * Episodes per team from the page's «Додано» line:
 * "Додано 12 СУБ 9 ОЗВ (Рідний Голос) / 9 ОЗВ (FanVoxUA)".
 */
export function parseDubCounts(html: string): DubCount[] {
  const note = matchFirst(html, /<div class="anp-added"[^>]*>([\s\S]*?)<\/div>/i);
  if (!note) return [];
  const counts: DubCount[] = [];
  for (const m of stripTags(note).matchAll(/([^/()]*)\(([^)]+)\)/g)) {
    const sub = Number(m[1].match(/(\d+)\s*СУБ/i)?.[1] ?? 0);
    const dub = Number(m[1].match(/(\d+)\s*ОЗВ/i)?.[1] ?? 0);
    if (sub || dub) counts.push({ team: m[2].trim(), sub, dub });
  }
  return counts;
}

export function parseAnimePage(html: string, pageUrl: string): ParsedAnime {
  const url = normalizeAnimeUrl(pageUrl);
  const ogTitle = matchFirst(html, /property="og:title"\s+content="([^"]+)"/i);
  const h2Title = matchFirst(html, /<h2[^>]*>\s*([\s\S]*?)<ul class="reset moder">/i);
  const h2Plain = matchFirst(html, /<h2[^>]*>\s*([^<]+)/i);
  const h1Title = matchFirst(html, /<h1[^>]*>\s*([\s\S]*?)<\/h1>/i);
  const docTitle = matchFirst(html, /<title>([^<]+)<\/title>/i);
  const name = firstRealName([h2Title, h1Title, ogTitle, docTitle, h2Plain]);
  if (!name) throw new Error('Could not parse anime title');

  const poster =
    matchFirst(html, /property="og:image"\s+content="([^"]+)"/i) ??
    matchFirst(html, /"thumbnail"\s*:\s*"([^"]+)"/i);

  const newsId = matchFirst(html, /var\s+dle_news_id\s*=\s*'(\d+)'/i) ?? newsIdFromUrl(url);

  const episodes = parseEpisodes(html);
  const genres = parseGenresFromFull(html);
  const similar = parseSimilar(html);

  return {
    url,
    newsId,
    name,
    posterUrl: poster ? absolutizeUrl(poster, SITE_ORIGIN) : null,
    genres,
    episodesCurrent: episodes.current,
    episodesTotal: episodes.total,
    dubs: parseDubCounts(html),
    similar,
  };
}

function parseYear(chunk: string): number | null {
  const fromLine =
    matchFirst(chunk, /Рік виходу[^:]*:\s*(\d{4})/i) ??
    matchFirst(chunk, /<dt>\s*Рік[^<]*<\/dt>\s*(\d{4})/i) ??
    matchFirst(chunk, /xfsearch\/year\/(\d{4})\//i);
  if (fromLine) {
    const y = Number(fromLine);
    return y >= 1960 && y <= 2100 ? y : null;
  }
  return null;
}

function parseRating(chunk: string): { rating: number | null; count: number | null } {
  const m =
    chunk.match(/(\d+(?:[.,]\d+)?)\s*\/\s*10\s*\((\d+)\)/) ??
    chunk.match(/current-rating[^>]*>\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return { rating: null, count: null };
  const rating = Number(String(m[1]).replace(',', '.'));
  const count = m[2] ? Number(m[2]) : null;
  return {
    rating: Number.isFinite(rating) ? rating : null,
    count: count != null && Number.isFinite(count) ? count : null,
  };
}

function parseAgeRating(chunk: string): string | null {
  const m = chunk.match(/\b(16\+|18\+|13\+|12\+|6\+|0\+)\b/);
  return m?.[1] ?? null;
}

/** Parse one list-card article (short or legacy story). */
function parseCatalogCard(chunk: string, scrapedAt: string): CatalogEntry | null {
  const href =
    matchFirst(chunk, /<a class="short-title"[^>]*href="([^"]+)"/i) ??
    matchFirst(chunk, /<h2[^>]*>\s*<a href="([^"]+)"/i) ??
    matchFirst(chunk, /href="(https?:\/\/anitube\.in\.ua\/\d+-[^"]+\.html)"/i);
  if (!href || !/\/\d+-[^/]+\.html/i.test(href)) return null;

  const url = absolutizeUrl(href, SITE_ORIGIN);
  const name = firstRealName([
    matchFirst(chunk, /<h2[^>]*>\s*([^<]+)/i),
    matchFirst(chunk, /<h2[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i),
    matchFirst(chunk, /title="Перегляд:\s*([^"]+)"/i),
    matchFirst(chunk, /<img[^>]+alt="([^"]+)"/i),
  ]);
  if (!name) return null;

  const poster =
    matchFirst(chunk, /<img[^>]+data-src="([^"]+)"/i) ??
    matchFirst(chunk, /<img[^>]+class="[^"]*poster[^"]*"[^>]+src="([^"]+)"/i) ??
    matchFirst(chunk, /<img[^>]+src="([^"]+)"/i);

  const episodes = parseEpisodes(chunk);

  const shortCat = matchFirst(chunk, /<div class="short-cat">([^<]+)/i);
  const genreLine = parseSdLine(chunk, 'Жанр');
  const categoryDt = matchFirst(chunk, /<dt>\s*Категорія:\s*<\/dt>\s*([^<\n]+)/i);
  const categories = shortCat
    ? shortCat
        .split(',')
        .map((g) => decodeEntities(g.trim()))
        .filter(Boolean)
    : genreLine
      ? parseLinkedList(genreLine)
      : categoryDt
        ? stripTags(categoryDt)
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
        : [];

  const translationLine =
    parseSdLine(chunk, 'Переклад') ??
    matchFirst(chunk, /<strong>\s*Переклад:\s*<\/strong>([\s\S]*?)(?:<br|<\/div|<dt)/i);
  const translations = translationLine ? parseLinkedList(translationLine) : [];

  const voiceLine =
    parseSdLine(chunk, 'Ролі озвучували') ??
    matchFirst(
      chunk,
      /<strong>\s*Ролі озвучували:\s*<\/strong>([\s\S]*?)(?:<br|<\/div|<dt)/i,
    );
  const voiceActors = voiceLine ? parseLinkedList(voiceLine) : [];

  const typeLine = parseSdLine(chunk, 'Тип');
  const animeType = typeLine ? stripTags(typeLine) || null : null;

  const descLine = parseSdLine(chunk, 'Опис');
  const description = descLine
    ? stripTags(descLine).replace(/\.{2,}$/, '').trim() || null
    : null;

  const dubSubLabel = matchFirst(
    chunk,
    /<div class="short-meta short-label[^"]*">\s*([^<]+?)\s*</i,
  );
  const cleanedLabel = dubSubLabel ? stripTags(dubSubLabel) || null : null;

  const lastListNote =
    matchFirst(chunk, /((?:Додано|Перегляд)[^<\n]{0,80})/i)?.trim() ?? null;

  const { rating, count: ratingCount } = parseRating(chunk);

  return {
    newsId: newsIdFromUrl(url),
    url,
    name,
    posterUrl: poster ? absolutizeUrl(poster, SITE_ORIGIN) : null,
    year: parseYear(chunk),
    episodesCurrent: episodes.current,
    episodesTotal: episodes.total,
    completion: deriveCompletion(episodes.current, episodes.total),
    categories: [...new Set(categories)],
    translations,
    voiceActors,
    rating,
    ratingCount,
    description,
    ageRating: parseAgeRating(chunk),
    animeType,
    dubSubLabel: cleanedLabel,
    lastListNote,
    scrapedAt,
  };
}

/** Parse all catalog cards from an /anime/ list page (or any listing HTML). */
export function parseCatalogResults(html: string, scrapedAt?: string): CatalogEntry[] {
  const at = scrapedAt ?? new Date().toISOString();
  const results: CatalogEntry[] = [];
  const seen = new Set<string>();
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let article: RegExpExecArray | null;
  while ((article = articleRe.exec(html)) !== null) {
    const entry = parseCatalogCard(article[1], at);
    if (!entry || seen.has(entry.url)) continue;
    seen.add(entry.url);
    results.push(entry);
  }
  return results;
}

/** Max page from pagination (`… 352`). */
export function parseMaxListPage(html: string): number {
  const pages = matchAll(html, /\/anime\/page\/(\d+)\//gi).map(Number);
  const current = matchFirst(html, /class="navigation"[\s\S]*?<span>(\d+)<\/span>/i);
  if (current) pages.push(Number(current));
  return pages.length ? Math.max(...pages) : 1;
}

export function animeListPageUrl(page: number): string {
  if (page <= 1) return `${SITE_ORIGIN}/anime/`;
  return `${SITE_ORIGIN}/anime/page/${page}/`;
}

export function parseSearchResults(html: string): SearchResult[] {
  return parseCatalogResults(html).map((e) => ({
    url: e.url,
    name: e.name,
    posterUrl: e.posterUrl,
    episodesCurrent: e.episodesCurrent || null,
    episodesTotal: e.episodesTotal,
    genres: e.categories,
  }));
}
