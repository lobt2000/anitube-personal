import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { STATUS_LABELS } from '../anitube/lists';
import { ActionToast } from '../components/ActionToast';
import { TitleActionsSheet } from '../components/TitleActionsSheet';
import { removeFromHistory, restoreHistory } from '../db/history';
import { deleteTitle, getTitleById, setFavorite, setNotifyMuted, setWatchedEpisode } from '../db/titles';
import type { TitleRow } from '../db/types';
import { createPendingDeletes } from '../lib/pendingDeletes';
import { canFinish } from '../lib/progress';
import { selection } from '../services/haptics';
import { cancelAiringReminders } from '../services/notifications';
import { changeTitleStatus } from '../services/siteSync';
import { TOAST_MS, useToast } from './useToast';

/**
 * The long-press menu of a tracked title, with undo for removals. Used by every
 * screen that lists titles: render `overlay` last and skip the rows in `removedIds`.
 * `reload` must be stable (useCallback) and read the latest filters by itself.
 */
export function useTitleActions({
  reload,
  inHistory = false,
}: {
  reload: () => Promise<void>;
  /** Adds «Прибрати з історії». */
  inHistory?: boolean;
}) {
  const [sheetTitle, setSheetTitle] = useState<TitleRow | null>(null);
  /** Titles hidden while their delete can still be undone or is being written. */
  const [removedIds, setRemovedIds] = useState<ReadonlySet<number>>(() => new Set());
  const { toast, show, hide } = useToast();

  const unhide = useCallback((id: number) => {
    setRemovedIds((ids) => new Set([...ids].filter((other) => other !== id)));
  }, []);

  const [pendingDeletes] = useState(() =>
    createPendingDeletes(async (id) => {
      // Too late to undo from here on.
      hide(`delete-${id}`);
      let deleted = false;
      try {
        const title = await getTitleById(id);
        await deleteTitle(id);
        deleted = true;
        if (title) void cancelAiringReminders(title.anitube_url);
      } finally {
        // Reload before unhiding, so the deleted row can't flash back. If the reload
        // fails, the row stays hidden: ids are never reused.
        const reloaded = await reload().then(
          () => true,
          () => false,
        );
        if (reloaded || !deleted) unhide(id);
      }
    }, TOAST_MS),
  );

  // Commit whatever is pending when the user leaves the screen or the app.
  useFocusEffect(
    useCallback(
      () => () => {
        void pendingDeletes.flushAll();
      },
      [pendingDeletes],
    ),
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void pendingDeletes.flushAll();
    });
    return () => {
      subscription.remove();
      void pendingDeletes.flushAll();
    };
  }, [pendingDeletes]);

  /** Apply a change, then refresh both the screen and the sheet if it is still open. */
  const update = async (change: (t: TitleRow) => Promise<Partial<TitleRow>>) => {
    const current = sheetTitle;
    if (!current) return;
    const patch = await change(current);
    setSheetTitle((shown) => (shown?.id === current.id ? { ...shown, ...patch } : shown));
    await reload();
  };

  const deleteWithUndo = () => {
    const current = sheetTitle;
    if (!current) return;
    setSheetTitle(null);
    pendingDeletes.schedule(current.id);
    setRemovedIds((ids) => new Set(ids).add(current.id));
    show({
      key: `delete-${current.id}`,
      message: `«${current.name}» видалено`,
      actionLabel: 'Скасувати',
      onAction: () => {
        if (pendingDeletes.cancel(current.id)) unhide(current.id);
      },
    });
  };

  const removeHistoryWithUndo = async () => {
    const current = sheetTitle;
    if (!current) return;
    setSheetTitle(null);
    const rows = await removeFromHistory(current.id);
    await reload();
    show({
      key: `history-${current.id}`,
      message: `«${current.name}» прибрано з історії`,
      actionLabel: 'Скасувати',
      onAction: () => void restoreHistory(rows).then(reload),
    });
  };

  /** Offer «Переглянуто» after a change that marked the very last episode as watched. */
  const offerFinish = useCallback(
    (title: TitleRow) => {
      if (!canFinish(title)) return;
      show({
        key: `finish-${title.id}`,
        message: `«${title.name}»: усі серії переглянуто`,
        actionLabel: `У «${STATUS_LABELS.completed}»`,
        onAction: () => void changeTitleStatus(title.id, 'completed').then(reload),
      });
    },
    [show, reload],
  );

  const overlay = (
    <>
      <ActionToast toast={toast} onHide={hide} />
      <TitleActionsSheet
        title={sheetTitle}
        onClose={() => setSheetTitle(null)}
        onSetStatus={(status) => {
          if (status === sheetTitle?.status) return;
          selection();
          void update(async (t) => {
            await changeTitleStatus(t.id, status);
            return { status };
          });
        }}
        onToggleFavorite={() => {
          selection();
          void update(async (t) => {
            const favorite = !t.is_favorite;
            await setFavorite(t.id, favorite);
            return { is_favorite: favorite ? 1 : 0 };
          });
        }}
        onToggleMute={() =>
          void update(async (t) => {
            const muted = !t.notify_muted;
            await setNotifyMuted(t.id, muted);
            if (muted) void cancelAiringReminders(t.anitube_url);
            return { notify_muted: muted ? 1 : 0 };
          })
        }
        onSetEpisode={(episode) =>
          void update(async (t) => ({ watched_episode: await setWatchedEpisode(t.id, episode) }))
        }
        onRemoveFromHistory={inHistory ? () => void removeHistoryWithUndo() : undefined}
        onDelete={deleteWithUndo}
      />
    </>
  );

  return { openActions: setSheetTitle as (title: TitleRow) => void, offerFinish, removedIds, overlay };
}
