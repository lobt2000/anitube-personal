import type { ShellStart } from '../anitube/playerShell';
import type { TrackPosition } from '../anitube/playerControls';
import type { PlaylistTrack } from '../anitube/playlist';
import { bestTrack, episodeIndex, teamOf } from './tracks';

export type Progress = {
  /** Tab labels of the usual dub. */
  labels: string[] | null;
  /** The labels are this title's own, not just what was last watched in another one. */
  own: boolean;
  watched: number;
  playEpisode: number;
  playTime: number;
};

export type AppStart =
  | { on: 'app'; start: ShellStart }
  /** The dub is only in a player that needs AniTube's page. */
  | { on: 'site'; start: TrackPosition };

/** The episode to open: the one left unfinished, else the next one. */
function wantedEpisode({ watched, playEpisode }: Progress): number {
  // An episode past the 85% mark counts as watched, so the next one is due.
  return playEpisode > watched ? playEpisode : watched + 1;
}

/**
 * Whether a list saved earlier is enough to open the title without asking AniTube first:
 * it has the wanted episode in the chosen dub, or that episode is not out yet.
 */
export function isListEnough(
  tracks: PlaylistTrack[],
  { start }: AppStart,
  progress: Progress,
  released: number,
): boolean {
  const wanted = wantedEpisode(progress);
  const chosen = tracks.find((t) => t.id === start.id)?.episodes[start.index];
  if (chosen?.n === wanted) return true;
  return (
    released > 0 &&
    wanted > released &&
    tracks.some((t) => t.episodes.some((e) => e.n >= released))
  );
}

/**
 * Whether the newer list only adds to the open one: every dub and episode keeps its place,
 * so the page can take it while the video plays.
 */
export function onlyAdds(open: PlaylistTrack[], newer: PlaylistTrack[]): boolean {
  return open.every((track) => {
    const same = newer.find((t) => t.id === track.id);
    return (
      same != null &&
      same.embeddable === track.embeddable &&
      same.labels.join('\n') === track.labels.join('\n') &&
      track.episodes.every((e, i) => same.episodes[i]?.label === e.label)
    );
  });
}

const asTracks = (tracks: PlaylistTrack[]) =>
  tracks.map((t) => ({ ...t, episodes: t.episodes.map((e) => ({ ...e, watched: false })) }));

/**
 * What to open: the usual dub where it was left, else the next episode. Null for an empty list.
 *
 * The user chose the app's player, so AniTube's page opens only when nothing here would do:
 * the dub this title is watched in is not here, or only subtitles are in place of a dub.
 */
export function chooseStart(tracks: PlaylistTrack[], progress: Progress): AppStart | null {
  if (!tracks.length) return null;
  const all = asTracks(tracks);
  const here = asTracks(tracks.filter((t) => t.embeddable));
  const wanted = progress.labels;
  const best = (wanted && bestTrack(all, wanted)) || null;
  const bestHere = (wanted && bestTrack(here, wanted)) || null;

  const unfinished = progress.playEpisode > progress.watched;
  const episode = wantedEpisode(progress);

  const team = best && teamOf(best.labels);
  const isOwnDub = progress.own && team != null && !!wanted && teamOf(wanted) === team;
  const onlyOnSite = isOwnDub ? !bestHere || teamOf(bestHere.labels) !== team : best && !bestHere;
  const track = onlyOnSite ? null : (bestHere ?? here[0]);
  if (!track) {
    const onSite = best ?? all[0];
    return { on: 'site', start: { id: onSite.id, index: episodeIndex(onSite, episode) } };
  }
  const index = episodeIndex(track, episode);
  const resume = unfinished && track.episodes[index].n === progress.playEpisode;
  return { on: 'app', start: { id: track.id, index, resumeAt: resume ? progress.playTime : 0 } };
}
