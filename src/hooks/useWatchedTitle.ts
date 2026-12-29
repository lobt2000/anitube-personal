import { useCallback, useEffect, useRef, useState } from 'react';
import { titleNewsId } from '../anitube/parser';
import { progressFromSite, type WatchedMessage } from '../anitube/playerBridge';
import { addHistory } from '../db/history';
import { getTitleById, markTitleSeen, setWatchedEpisode } from '../db/titles';
import type { TitleRow } from '../db/types';
import { success } from '../services/haptics';
import { changeTitleStatus } from '../services/siteSync';

/**
 * The title being watched: opening it goes to the history and clears NEW, and its
 * progress follows the player. `title` is undefined while it loads, null for a page
 * that is not from the user's lists.
 */
export function useWatchedTitle(titleId: number | null) {
  const [title, setTitle] = useState<TitleRow | null | undefined>(
    titleId == null ? null : undefined,
  );

  useEffect(() => {
    if (titleId == null) return;
    let cancelled = false;
    void (async () => {
      await markTitleSeen(titleId);
      await addHistory(titleId, 'opened');
      const row = await getTitleById(titleId);
      if (!cancelled) setTitle(row);
    })();
    return () => {
      cancelled = true;
    };
  }, [titleId]);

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

  const finish = useCallback(async () => {
    if (id == null) return;
    await changeTitleStatus(id, 'completed');
    success();
    patch({ status: 'completed' });
  }, [id, patch]);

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

  return { title, setEpisode, finish, onSiteMark: setSiteMark };
}

export type WatchedTitle = ReturnType<typeof useWatchedTitle>;
