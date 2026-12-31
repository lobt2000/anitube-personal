/** Comparing titles between AniHub and AniTube (no RN imports, unit-tested). */

/** «A / B» on AniTube: two translations of one title. */
const ALIASES = /\s+\/\s+/;

const SEASON_PATTERNS = [
  /(\d+)\s*(?:-?(?:й|ий|ій))?\s+сезон/,
  /сезон\s+(\d+)/,
  /(\d+)(?:st|nd|rd|th)\s+season/,
  /season\s+(\d+)/,
  // «Перший орден 2»
  /\s([2-9])$/,
];

export function normalizeTitle(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ґ/g, 'г')
    .replace(/[ʼ’'`´]/g, '')
    .replace(/[!?.,:;"«»„“”()[\]{}—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSeason(normalized: string): { base: string; season: number | null } {
  for (const pattern of SEASON_PATTERNS) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const base = normalized.replace(pattern, ' ').replace(/\s+/g, ' ').trim();
    if (base) return { base, season: Number(match[1]) };
  }
  return { base: normalized, season: null };
}

export type TitleKey = { bases: string[]; season: number };

/** Every name of one title without its season, and the season (1 when none is named). */
export function titleKey(names: (string | null | undefined)[]): TitleKey {
  const parts = names
    .flatMap((name) => (name ?? '').split(ALIASES))
    .map(normalizeTitle)
    .filter(Boolean)
    .map(splitSeason);
  return {
    bases: [...new Set(parts.map((p) => p.base))],
    season: parts.find((p) => p.season != null)?.season ?? 1,
  };
}

export function sameTitle(a: TitleKey, b: TitleKey): boolean {
  return a.season === b.season && a.bases.some((base) => b.bases.includes(base));
}

/** The name to search for: the first of the aliases, without season and year. */
export function searchName(name: string): string {
  const first = name.split(ALIASES)[0];
  const bare = first
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[:,.]?\s*(?:\d+\s+сезон|сезон\s+\d+).*$/i, ' ')
    .replace(/\s+[2-9]\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return bare || first.trim();
}

type SitePage = { name: string; episodesCurrent: number | null; episodesTotal: number | null };

/** A dub on AniTube is this many episodes behind the broadcast at most. */
const MAX_BEHIND = 3;
/** More results than this say the search did not understand the name. */
const MAX_VAGUE_RESULTS = 10;

/**
 * AniTube's page for a title that airs now, among the results of a search by its
 * original name. The translations often differ («Коло духів» / «Коло душ»), so when no
 * name fits, the only series that is at this very episode does.
 */
export function pickAiringPage<T extends SitePage>(
  names: (string | null | undefined)[],
  episode: number,
  results: T[],
): T | null {
  const key = titleKey(names);
  const byName = results.filter((r) => sameTitle(key, titleKey([r.name])));
  if (byName.length) return byName.length === 1 ? byName[0] : null;
  if (results.length > MAX_VAGUE_RESULTS) return null;

  const airing = results.filter(({ name, episodesCurrent: current, episodesTotal: total }) => {
    if (current == null || current > episode || current < episode - MAX_BEHIND) return false;
    if (total != null && (total < episode || current >= total)) return false;
    return titleKey([name]).season === key.season;
  });
  return airing.length === 1 ? airing[0] : null;
}
