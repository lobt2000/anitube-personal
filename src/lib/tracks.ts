import type { Track, TrackPosition } from '../anitube/playerControls';

/**
 * Dubs and players of a title, as AniTube's tabs name them. Most titles have three rows
 * of tabs («ОЗВУЧЕННЯ» › «Glass Moon» › «ПЛЕЄР MOON»), some fewer, some a season row too,
 * so a dub is kept as its tab labels, told apart by what they say.
 */

const norm = (label: string) => label.toLocaleLowerCase('uk').replace(/\s+/g, ' ').trim();
const isKind = (label: string) => /^(субтитри|озвуч)/.test(norm(label));
const isPlayer = (label: string) => /^плеєр(\s|$)/.test(norm(label));

type Parts = { kind: string | null; player: string | null; teams: string[] };

function partsOf(labels: string[]): Parts {
  return {
    kind: labels.map(norm).find(isKind) ?? null,
    player: labels.map(norm).find(isPlayer) ?? null,
    teams: labels.filter((l) => !isKind(l) && !isPlayer(l)).map(norm),
  };
}

/** The dub's team, as the site writes it, or null when the page has no such tab. */
export function teamOf(labels: string[]): string | null {
  return labels.find((l) => !isKind(l) && !isPlayer(l)) ?? null;
}

/**
 * The track closest to the wanted one: the team counts most, then the player. Dub and
 * subtitles are never swapped. Null when nothing matches, so the site's choice stays.
 */
export function bestTrack(tracks: Track[], wanted: string[]): Track | null {
  const want = partsOf(wanted);
  let best: Track | null = null;
  let bestScore = 0;
  for (const track of tracks) {
    const have = partsOf(track.labels);
    if (want.kind && have.kind && want.kind !== have.kind) continue;
    const score =
      (want.kind && have.kind ? 1 : 0) +
      have.teams.filter((team) => want.teams.includes(team)).length * 4 +
      (want.player && want.player === have.player ? 2 : 0);
    if (score > bestScore) {
      best = track;
      bestScore = score;
    }
  }
  return best;
}

/** Index of the episode in the track, or of the last one before it when it is not out there yet. */
export function episodeIndex(track: Track, episode: number): number {
  let best = 0;
  let bestNumber = 0;
  track.episodes.forEach(({ n }, index) => {
    if (n > bestNumber && n <= episode) {
      best = index;
      bestNumber = n;
    }
  });
  return best;
}

/** The episode after this one in the same dub, or null after the last one. */
export function nextEpisode(
  tracks: Track[],
  active: TrackPosition,
): { position: TrackPosition; label: string } | null {
  const index = active.index + 1;
  const episode = tracks.find((t) => t.id === active.id)?.episodes[index];
  return episode ? { position: { id: active.id, index }, label: episode.label } : null;
}

/** What to open on a title the site remembers nothing about, or null to leave it as it is. */
export function startPosition(
  tracks: Track[],
  active: TrackPosition,
  wanted: string[] | null,
  episode: number,
): TrackPosition | null {
  const track =
    (wanted ? bestTrack(tracks, wanted) : null) ?? tracks.find((t) => t.id === active.id);
  if (!track) return null;
  const index = episodeIndex(track, episode);
  return track.id === active.id && index === active.index ? null : { id: track.id, index };
}

export type TrackTab = { id: string; label: string; selected: boolean };

const prefix = (id: string, level: number) => id.split('_').slice(0, level + 2).join('_');

/** The rows of tabs around the active track, as on the page. */
export function tabRows(tracks: Track[], activeId: string): TrackTab[][] {
  const active = tracks.find((t) => t.id === activeId);
  if (!active) return [];
  return active.labels.map((_, level) => {
    const tabs = new Map<string, TrackTab>();
    for (const track of tracks) {
      if (level > 0 && prefix(track.id, level - 1) !== prefix(activeId, level - 1)) continue;
      const id = prefix(track.id, level);
      if (track.labels[level] == null || tabs.has(id)) continue;
      tabs.set(id, { id, label: track.labels[level], selected: id === prefix(activeId, level) });
    }
    return [...tabs.values()];
  });
}

/** Where a tap on a tab leads: the same team and player if it has them, the same episode. */
export function tabTarget(
  tracks: Track[],
  active: TrackPosition,
  tabId: string,
): TrackPosition | null {
  const from = tracks.find((t) => t.id === active.id);
  const under = tracks.filter((t) => t.id === tabId || t.id.startsWith(`${tabId}_`));
  if (!from || !under.length) return null;
  const want = partsOf(from.labels);
  const score = (t: Track) => {
    const have = partsOf(t.labels);
    return (
      have.teams.filter((team) => want.teams.includes(team)).length * 2 +
      (want.player != null && want.player === have.player ? 1 : 0)
    );
  };
  const track = under.reduce((a, b) => (score(b) > score(a) ? b : a));
  return { id: track.id, index: episodeIndex(track, from.episodes[active.index]?.n ?? 0) };
}

/** Episodes a site page reports for one team. */
export type DubCount = { team: string; sub: number; dub: number };

/** How many episodes the dub has by the page's «Додано» line, or null when it isn't named there. */
export function dubEpisodes(counts: DubCount[], labels: string[]): number | null {
  const { kind, teams } = partsOf(labels);
  const count = counts.find((c) => teams.includes(norm(c.team)));
  if (!count) return null;
  if (kind?.startsWith('субтитри')) return count.sub || null;
  return count.dub || (kind ? null : count.sub || null);
}

/** The latest episode this team has in any player. */
export function latestEpisode(tracks: Track[], labels: string[]): number {
  const want = partsOf(labels);
  let latest = 0;
  for (const track of tracks) {
    const have = partsOf(track.labels);
    if (have.kind !== want.kind || have.teams.join('|') !== want.teams.join('|')) continue;
    for (const { n } of track.episodes) latest = Math.max(latest, n);
  }
  return latest;
}

/** Stored tab labels, or null when nothing usable is stored. */
export function parseLabels(json: string | null | undefined): string[] | null {
  if (!json) return null;
  try {
    const labels: unknown = JSON.parse(json);
    if (!Array.isArray(labels)) return null;
    const strings = labels.filter((l): l is string => typeof l === 'string');
    return strings.length ? strings : null;
  } catch {
    return null;
  }
}
