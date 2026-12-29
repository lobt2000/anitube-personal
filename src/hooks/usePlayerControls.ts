import { useCallback, useEffect, useRef, useState } from 'react';
import {
  playerCommand,
  type ControlsMessage,
  type PlaybackMessage,
  type TrackPosition,
  type TracksMessage,
} from '../anitube/playerControls';
import { newsIdFromUrl, titleNewsId } from '../anitube/parser';
import { getSetting, setSetting } from '../db/settings';
import { savePlayPosition, saveTrack } from '../db/titles';
import type { TitleRow } from '../db/types';
import { isNearEnd, parseSpeed, type SleepOption } from '../lib/playerOptions';
import { latestEpisode, nextEpisode, parseLabels, startPosition } from '../lib/tracks';

const SPEED_KEY = 'player_speed';
/** The dub last watched in any title, for titles opened for the first time. */
export const TRACK_KEY = 'player_track';

/** Playback this long is watching, not a look at the player: worth remembering. */
const REMEMBER_AFTER_S = 30;

type Options = {
  url: string;
  /** Undefined while it loads, null when the page is not from the user's lists. */
  title: TitleRow | null | undefined;
  /** Open this first, whatever the site remembers. */
  start?: { position: TrackPosition; play: boolean } | null;
  /** Runs JavaScript in the page. */
  run: (script: string) => void;
};

/**
 * The app's side of PLAYER_CONTROLS_JS: speed that stays for every episode, the usual
 * dub on new titles, the place where the video was left, the sleep timer.
 */
export function usePlayerControls({ url, title, start = null, run }: Options) {
  const [playback, setPlayback] = useState<PlaybackMessage | null>(null);
  const [tracks, setTracks] = useState<TracksMessage | null>(null);
  const [speed, setSpeedState] = useState(1);
  const [sleep, setSleepState] = useState<SleepOption>(0);
  /** The sleep timer stopped the video: the screen may turn off until it plays again. */
  const [asleep, setAsleep] = useState(false);
  /** Null until read from the settings. */
  const [usual, setUsual] = useState<{ labels: string[] | null } | null>(null);

  const newsId = title ? titleNewsId(title) : newsIdFromUrl(url);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [savedSpeed, savedTrack] = await Promise.all([
        getSetting(SPEED_KEY).catch(() => null),
        getSetting(TRACK_KEY).catch(() => null),
      ]);
      if (cancelled) return;
      setSpeedState(parseSpeed(savedSpeed));
      setUsual({ labels: parseLabels(savedTrack) });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The script starts anew with every page, so it is told the speed after each load.
  const ready = tracks != null;
  useEffect(() => {
    if (ready) run(playerCommand('setSpeed', speed));
  }, [ready, speed, run]);

  const setSpeed = useCallback((next: number) => {
    setSpeedState(next);
    void setSetting(SPEED_KEY, String(next)).catch(() => undefined);
  }, []);

  // ---- A title the site remembers nothing about: the usual dub, the next episode ----

  const started = useRef(false);
  useEffect(() => {
    if (!tracks || !usual || title === undefined || started.current) return;
    started.current = true;
    if (start && tracks.newsId === newsId) {
      const { id, index } = start.position;
      run(playerCommand('select', id, index, start.play));
      return;
    }
    // The user may already be watching, or be on another title's page.
    if (!tracks.fresh || tracks.newsId !== newsId) return;
    if (playback && playback.state !== 'idle') return;
    const target = startPosition(
      tracks.tracks,
      tracks.active,
      parseLabels(title?.track_json) ?? usual.labels,
      (title?.watched_episode ?? 0) + 1,
    );
    if (target) run(playerCommand('select', target.id, target.index, false));
  }, [tracks, usual, title, newsId, playback, start, run]);

  // ---- Remember the dub and the place ----

  const saved = useRef('');
  useEffect(() => {
    if (!playback || !tracks || !newsId || playback.newsId !== newsId) return;
    if (playback.state !== 'playing' && playback.state !== 'paused') return;
    if (playback.time < REMEMBER_AFTER_S) return;
    if (title && playback.episode > 0) {
      void savePlayPosition(title.id, playback.episode, playback.time).catch(() => undefined);
    }
    const track = tracks.tracks.find((t) => t.id === tracks.active.id);
    if (!track?.labels.length) return;
    const latest = latestEpisode(tracks.tracks, track.labels);
    const key = JSON.stringify([track.labels, latest]);
    if (saved.current === key) return;
    saved.current = key;
    void setSetting(TRACK_KEY, JSON.stringify(track.labels)).catch(() => undefined);
    if (title) void saveTrack(title.id, track.labels, latest).catch(() => undefined);
  }, [playback, tracks, title, newsId]);

  // ---- Sleep timer ----

  const fallAsleep = useCallback(() => {
    setSleepState(0);
    setAsleep(true);
  }, []);

  const setSleep = useCallback(
    (next: SleepOption) => {
      setSleepState(next);
      setAsleep(false);
      run(playerCommand('stopAtEnd', next === 'episode'));
    },
    [run],
  );

  useEffect(() => {
    if (typeof sleep !== 'number' || sleep === 0) return;
    const timer = setTimeout(() => {
      run(playerCommand('pause'));
      fallAsleep();
    }, sleep * 60_000);
    return () => clearTimeout(timer);
  }, [sleep, run, fallAsleep]);

  // ---- Messages from the page ----

  const onMessage = useCallback(
    (message: ControlsMessage) => {
      if (message.type === 'tracks') {
        setTracks(message);
      } else if (message.type === 'slept') {
        fallAsleep();
      } else {
        setPlayback(message);
      }
    },
    [fallAsleep],
  );

  /** A new page is loading: its script reports from scratch. */
  const reset = useCallback(() => {
    setPlayback(null);
    setTracks(null);
    setSleepState((current) => (current === 'episode' ? 0 : current));
    started.current = false;
  }, []);

  const seekBy = useCallback((seconds: number) => run(playerCommand('seekBy', seconds)), [run]);
  const select = useCallback(
    ({ id, index }: TrackPosition) => run(playerCommand('select', id, index, true)),
    [run],
  );

  const state = playback?.state ?? 'idle';
  const nearEnd =
    playback != null &&
    (state === 'playing' || state === 'paused') &&
    isNearEnd(playback.time, playback.duration);
  return {
    tracks,
    canSeek: playback != null && playback.supported && (state === 'playing' || state === 'paused'),
    /** What the video plays at; the player's own menu may have changed it. */
    speed: state === 'playing' || state === 'paused' ? (playback?.speed ?? speed) : speed,
    setSpeed,
    sleep,
    setSleep,
    /** False while the video is known to stand still. */
    keepAwake: state === 'playing' || (state !== 'paused' && !asleep),
    /** The episode to offer near the end of this one. */
    next: nearEnd && tracks ? nextEpisode(tracks.tracks, tracks.active) : null,
    seekBy,
    select,
    onMessage,
    reset,
  };
}
