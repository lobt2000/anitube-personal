import type { AniHubListItem, AniHubMatchConfidence } from '../db/types';
import { sameTitle, titleKey } from './titleKey';

function exactHits(queryName: string, candidates: AniHubListItem[]): AniHubListItem[] {
  const query = titleKey([queryName]);
  return candidates.filter((c) =>
    sameTitle(query, titleKey([c.title_ukrainian, c.title_original, c.title_english])),
  );
}

function normalizeType(t: string | null | undefined): string | null {
  if (!t) return null;
  const normalized = t.trim().toLowerCase();
  switch (normalized) {
    case 'тб':
    case 'tb':
    case 'tv':
      return 'tv';
    case 'повнометражне':
    case 'movie':
      return 'movie';
    case 'короткометражне':
      // AniHub has no reliable "short" type, so compare shorts as movies.
      return 'movie';
    case 'тб-спешл':
    case 'special':
      return 'special';
    default:
      return normalized;
  }
}

export function pickConfidentMatch(
  queryName: string,
  candidates: AniHubListItem[],
  hints?: { year?: number | null; type?: string | null; malId?: number | null },
): { item: AniHubListItem; confidence: AniHubMatchConfidence } | null {
  if (hints?.malId != null) {
    const byMal = candidates.filter((c) => c.mal_id === hints.malId);
    if (byMal.length === 1) return { item: byMal[0], confidence: 'exact' };
  }

  const hits = exactHits(queryName, candidates);
  if (hits.length === 1) return { item: hits[0], confidence: 'exact' };
  if (hits.length === 0) return null;

  let filtered = hits;
  const year = hints?.year;
  if (year != null) {
    const byYear = filtered.filter((c) => c.year === year);
    if (byYear.length === 1) return { item: byYear[0], confidence: 'disambiguated' };
    if (byYear.length > 1) filtered = byYear;
    else return null;
  }

  const type = normalizeType(hints?.type);
  if (type) {
    const byType = filtered.filter((c) => normalizeType(c.type) === type);
    if (byType.length === 1) return { item: byType[0], confidence: 'disambiguated' };
  }

  return null;
}
