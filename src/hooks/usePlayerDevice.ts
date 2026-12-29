import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { holdSiteRequests } from '../anitube/fetch';

/** What the open player asks of the phone: its network share, orientation and screen. */

/**
 * While AniTube's page is on screen, the app's own AniTube requests (update scan) wait:
 * they share the phone's rate-limit budget with the page and its player.
 */
export function useHoldSiteRequestsWhileActive(onSite: boolean) {
  useEffect(() => {
    if (!onSite) return;
    let release: (() => void) | null = null;
    const sync = (state: string) => {
      if (state === 'active') {
        release ??= holdSiteRequests();
      } else {
        // In the background, let the scan run (the background task needs it).
        release?.();
        release = null;
      }
    };
    // Opened by a tap, so an unknown state means the app is in front.
    sync(AppState.currentState ?? 'active');
    const subscription = AppState.addEventListener('change', sync);
    return () => {
      subscription.remove();
      release?.();
    };
  }, [onSite]);
}

function lockOrientation(lock: ScreenOrientation.OrientationLock) {
  void ScreenOrientation.lockAsync(lock).catch(() => undefined);
}

/**
 * Landscape while the video is fullscreen, even with the phone's auto-rotate off;
 * portrait again when it leaves fullscreen and when the player closes.
 */
export function useFullscreenOrientation() {
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current);
      lockOrientation(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    },
    [],
  );
  return useCallback((on: boolean) => {
    if (pending.current) clearTimeout(pending.current);
    // Entering: after react-native-webview's own switch to "unspecified" on fullscreen.
    pending.current = setTimeout(
      () => {
        pending.current = null;
        lockOrientation(
          on
            ? ScreenOrientation.OrientationLock.LANDSCAPE
            : ScreenOrientation.OrientationLock.PORTRAIT_UP,
        );
      },
      on ? 250 : 0,
    );
  }, []);
}

const KEEP_AWAKE_TAG = 'player';

/** Keep the screen on, unless the video is known to stand still. */
export function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [on]);
}
