import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPlaylist } from '../anitube/fetch';
import type { TrackPosition } from '../anitube/playerControls';
import { buildPlayerShell, shellUrl } from '../anitube/playerShell';
import type { PlaylistTrack } from '../anitube/playlist';
import { newsIdFromUrl, normalizeAnimeUrl } from '../anitube/parser';
import { getSavedPlaylist, savePlaylist } from '../db/playlists';
import { getSetting, setSetting } from '../db/settings';
import { findTitleByUrl, getTitleById } from '../db/titles';
import { chooseStart, isListEnough, onlyAdds, type AppStart, type Progress } from '../lib/appPlayer';
import { parseLabels } from '../lib/tracks';
import { TRACK_KEY } from './usePlayerControls';

const VIEW_KEY = 'player_view';

/** A list saved this recently is not asked for again. */
const REFRESH_AFTER_MS = 10 * 60_000;

type SiteStart = { position: TrackPosition; play: boolean };

export type PlayerView =
  | { kind: 'loading' }
  /** AniTube's page; `notice` says why it opened in place of the app's player. */
  | { kind: 'site'; start: SiteStart | null; notice: string | null }
  | {
      kind: 'app';
      html: string;
      baseUrl: string;
      tracks: PlaylistTrack[];
      /** The tracks are newer than those in `html`: the page has to be told. */
      newer: boolean;
    };

const site = (start: SiteStart | null = null, notice: string | null = null): PlayerView => ({
  kind: 'site',
  start,
  notice,
});

function viewOf(
  newsId: string,
  tracks: PlaylistTrack[],
  choice: AppStart | null,
  watched: number,
): PlayerView {
  if (!choice) return site(null, 'Не знайшов тут списку серій, тому відкрив сайт.');
  if (choice.on === 'site') {
    return site({ position: choice.start, play: false }, 'Ця озвучка грає лише на сторінці сайту.');
  }
  return {
    kind: 'app',
    html: buildPlayerShell(tracks, choice.start, watched),
    baseUrl: shellUrl(newsId),
    tracks,
    newer: false,
  };
}

/** The title's episodes from AniTube, kept for the next time. */
async function loadPlaylist(newsId: string, url: string, urgent: boolean) {
  const tracks = await fetchPlaylist(url, { urgent });
  if (tracks.length) await savePlaylist(newsId, tracks).catch(() => undefined);
  return tracks;
}

type Opened = {
  view: PlayerView;
  /** Reads the list again when the saved one was opened and is not recent. */
  refresh?: () => Promise<PlaylistTrack[]>;
};

async function openApp(titleId: number | null, url: string): Promise<Opened> {
  const newsId = newsIdFromUrl(url);
  if (!newsId) return { view: site(null, 'Цю сторінку застосунок показує лише на сайті.') };
  const [title, usual, saved] = await Promise.all([
    titleId == null ? findTitleByUrl(normalizeAnimeUrl(url)) : getTitleById(titleId),
    getSetting(TRACK_KEY),
    getSavedPlaylist(newsId).catch(() => null),
  ]);
  const watched = title?.watched_episode ?? 0;
  const own = parseLabels(title?.track_json);
  const progress: Progress = {
    labels: own ?? parseLabels(usual),
    own: own != null,
    watched,
    playEpisode: title?.play_episode ?? 0,
    playTime: title?.play_time ?? 0,
  };

  const savedChoice = saved && chooseStart(saved.tracks, progress);
  if (
    saved &&
    savedChoice &&
    isListEnough(saved.tracks, savedChoice, progress, title?.episodes_current ?? 0)
  ) {
    const recent = Math.abs(Date.now() - saved.fetchedAt) < REFRESH_AFTER_MS;
    return {
      view: viewOf(newsId, saved.tracks, savedChoice, watched),
      refresh: recent ? undefined : () => loadPlaylist(newsId, url, false),
    };
  }
  try {
    const tracks = await loadPlaylist(newsId, url, true);
    return { view: viewOf(newsId, tracks, chooseStart(tracks, progress), watched) };
  } catch (error) {
    // No answer from AniTube: the saved list still plays.
    if (saved && savedChoice) return { view: viewOf(newsId, saved.tracks, savedChoice, watched) };
    throw error;
  }
}

/** Where the video plays: on AniTube's page, or on the app's own page with only the player. */
export function usePlayerView(titleId: number | null, url: string) {
  const [view, setView] = useState<PlayerView>({ kind: 'loading' });
  /** The latest request to open something; what older ones find comes too late. */
  const latest = useRef(0);

  const open = useCallback(
    async (app: boolean, start: SiteStart | null) => {
      latest.current += 1;
      const request = latest.current;
      setView(app ? { kind: 'loading' } : site(start));
      if (!app) return;
      const { view: next, refresh } = await openApp(titleId, url).catch(
        (): Opened => ({
          view: site(null, 'Не вдалося отримати список серій, тому відкрив сайт.'),
        }),
      );
      if (latest.current !== request) return;
      setView(next);
      const tracks = await refresh?.().catch(() => null);
      if (!tracks || latest.current !== request) return;
      setView((shown) =>
        shown.kind === 'app' && onlyAdds(shown.tracks, tracks)
          ? { ...shown, tracks, newer: true }
          : shown,
      );
    },
    [titleId, url],
  );

  useEffect(() => {
    const request = latest;
    const before = request.current;
    void getSetting(VIEW_KEY)
      .catch(() => null)
      .then((saved) => {
        // Unless the player is closed by now.
        if (request.current === before) void open(saved === 'app', null);
      });
    return () => {
      request.current += 1;
    };
  }, [open]);

  /** The user's choice, for the next titles too. */
  const choose = useCallback(
    (app: boolean, start: SiteStart | null = null) => {
      void open(app, start);
      void setSetting(VIEW_KEY, app ? 'app' : 'site').catch(() => undefined);
    },
    [open],
  );

  /** This time only. */
  const openOnSite = useCallback((start: SiteStart | null) => void open(false, start), [open]);

  return { view, choose, openOnSite };
}
