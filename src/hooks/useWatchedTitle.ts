import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeAnimeUrl, titleNewsId } from '../anitube/parser';
import { progressFromSite, type WatchedMessage } from '../anitube/playerBridge';
import { addHistory } from '../db/history';
import { findTitleByUrl, getTitleById, markTitleSeen, setWatchedEpisode } from '../db/titles';
import type { TitleRow, TitleStatus } from '../db/types';
import { success } from '../services/haptics';
import { changeTitleStatus } from '../services/siteSync';
import { addTitleByUrl } from '../services/updater';

async function findListed(url: string): Promise<TitleRow | null> {
  try {
    return await findTitleByUrl(normalizeAnimeUrl(url));
  } catch {
    // Not a title's page.
    return null;
  }
}

/**
 * The title being watched: opening it goes to the history and clears NEW, and its
 * progress follows the player. `title` is undefined while it loads, null for a page
 * that is not from the user's lists.
 */
export function useWatchedTitle(titleId: number | null, url: string) {
  const [title, setTitle] = useState<TitleRow | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Opened from a recommendation, it may be in the lists all the same.
      const id = titleId ?? (await findListed(url))?.id;
      if (id != null) {
        await markTitleSeen(id);
        await addHistory(id, 'opened');
      }
      const row = id == null ? null : await getTitleById(id);
      if (!cancelled) setTitle(row);
    })().catch(() => {
      // Never leave the screen waiting for the title.
      if (!cancelled) setTitle(null);
    });
    return () => {
      cancelled = true;
    };
  }, [titleId, url]);

  const patch = useCallback(
    (change: Partial<TitleRow>) =>
      setTitle((current) => (current ? { ...current, ...change } : current)),
    [],
  );

  const id = title?.id;
  const setEpisode = useCallback(
    async (episode: number) => {
      if (id != null) patch({ watched_episode: await setWatchedEpisode(id, episode) });
    },
    [id, patch],
  );

  /** Move the title to a list; one that is in none is added first (reads its page). */
  const setStatus = useCallback(
    async (status: TitleStatus) => {
      if (id != null) {
        await changeTitleStatus(id, status);
        patch({ status });
      } else {
        const added = await addTitleByUrl(url, { status });
        await addHistory(added.id, 'opened');
        setTitle(added);
      }
      success();
    },
    [id, url, patch],
  );

  // The site's player marks an episode watched after 85% of it: move progress
  // forward to match. Waits for the title to load; each mark is applied once
  // (progress is capped at released episodes, so it may stay below the mark).
  const [siteMark, setSiteMark] = useState<WatchedMessage | null>(null);
  const appliedMark = useRef<WatchedMessage | null>(null);
  useEffect(() => {
    if (!title || !siteMark || appliedMark.current === siteMark) return;
    appliedMark.current = siteMark;
    const next = progressFromSite(siteMark, titleNewsId(title), title.watched_episode);
    if (next == null) return;
    void setWatchedEpisode(title.id, next).then((saved) => patch({ watched_episode: saved }));
  }, [title, siteMark, patch]);

  return { title, setEpisode, setStatus, onSiteMark: setSiteMark };
}

export type WatchedTitle = ReturnType<typeof useWatchedTitle>;
