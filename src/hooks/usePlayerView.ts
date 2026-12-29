import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPlaylist } from '../anitube/fetch';
import type { TrackPosition } from '../anitube/playerControls';
import { buildPlayerShell, shellUrl } from '../anitube/playerShell';
import type { PlaylistTrack } from '../anitube/playlist';
import { newsIdFromUrl } from '../anitube/parser';
import { getSetting, setSetting } from '../db/settings';
import { getTitleById } from '../db/titles';
import { chooseStart } from '../lib/appPlayer';
import { parseLabels } from '../lib/tracks';
import { TRACK_KEY } from './usePlayerControls';

const VIEW_KEY = 'player_view';

type SiteStart = { position: TrackPosition; play: boolean };

export type PlayerView =
  | { kind: 'loading' }
  /** AniTube's page; `notice` says why it opened in place of the app's player. */
  | { kind: 'site'; start: SiteStart | null; notice: string | null }
  | { kind: 'app'; html: string; baseUrl: string; tracks: PlaylistTrack[] };

const site = (start: SiteStart | null = null, notice: string | null = null): PlayerView => ({
  kind: 'site',
  start,
  notice,
});

async function openApp(titleId: number | null, url: string): Promise<PlayerView> {
  const newsId = newsIdFromUrl(url);
  if (!newsId) return site(null, 'Цю сторінку застосунок показує лише на сайті.');
  const [title, usual, tracks] = await Promise.all([
    titleId == null ? null : getTitleById(titleId),
    getSetting(TRACK_KEY),
    fetchPlaylist(url),
  ]);
  const watched = title?.watched_episode ?? 0;
  const own = parseLabels(title?.track_json);
  const choice = chooseStart(tracks, {
    labels: own ?? parseLabels(usual),
    own: own != null,
    watched,
    playEpisode: title?.play_episode ?? 0,
    playTime: title?.play_time ?? 0,
  });
  if (!choice) return site(null, 'Не знайшов тут списку серій, тому відкрив сайт.');
  if (choice.on === 'site') {
    return site({ position: choice.start, play: false }, 'Ця озвучка грає лише на сторінці сайту.');
  }
  return {
    kind: 'app',
    html: buildPlayerShell(tracks, choice.start, watched),
    baseUrl: shellUrl(newsId),
    tracks,
  };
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
      const next = await openApp(titleId, url).catch(() =>
        site(null, 'Не вдалося отримати список серій, тому відкрив сайт.'),
      );
      if (latest.current === request) setView(next);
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
