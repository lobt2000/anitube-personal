import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { runAniHubMapBatch } from '../anihub/map';
import {
  countHiddenRecommendations,
  hideRecommendation,
  unhideRecommendation,
} from '../db/hiddenRecommendations';
import { describeSiteError, errorMessage } from '../lib/errorMessage';
import { openWatch } from '../navigation/watch';
import { ensureBundledCatalogImported } from '../services/catalogBootstrap';
import { syncCatalogIncremental } from '../services/catalogSync';
import {
  buildRecommendations,
  enrichFromWatchHistory,
  warmMalRecommendations,
} from '../services/recommendations';
import {
  countHistorySources,
  invalidateRecommendationsCache,
  loadCachedRecommendations,
  recommendationsFingerprint,
  recordRecFeedback,
  updateCachedRecommendations,
  type Recommendation,
} from '../services/recommendationStore';
import { addTitleByUrl } from '../services/updater';
import type { Toast } from './useToast';

/** Once per app start. */
let aniHubBatchStarted = false;

/**
 * Map a few more titles to AniHub/MAL, then pre-fetch MAL "also liked" lists.
 * Either result changes what the next build can find, so the cache is dropped.
 */
function startAniHubBatch() {
  if (aniHubBatchStarted) return;
  aniHubBatchStarted = true;
  void runAniHubMapBatch()
    .then(async ({ mapped, enriched }) => {
      const warmed = await warmMalRecommendations().catch(() => 0);
      if (mapped > 0 || enriched > 0 || warmed > 0) await invalidateRecommendationsCache();
    })
    .catch(() => undefined);
}

/** «Для вас»: the list, how its build is going, and what a card's buttons do. */
export function useRecommendations(show: (toast: Toast) => void) {
  const [items, setItems] = useState<Recommendation[]>([]);
  /** The same list for actions that finish later. */
  const itemsRef = useRef<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  /** What the running build is doing; null when it is done. */
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Titles in the lists the recommendations are based on (null before the first count). */
  const [tasteCount, setTasteCount] = useState<number | null>(null);
  const [hiddenCount, setHiddenCount] = useState(0);
  /** The card whose action is running. */
  const [busyUrl, setBusyUrl] = useState<string | null>(null);

  const showItems = useCallback((next: Recommendation[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  /** From the cache while nothing changed; `rebuild` also reads the genres that are missing. */
  const load = useCallback(
    async (rebuild: boolean) => {
      setLoading(true);
      setError(null);
      try {
        await ensureBundledCatalogImported();
        const stats = await countHistorySources();
        const taste = stats.watching + stats.completed + stats.planned;
        setTasteCount(taste);

        if (!rebuild) {
          const cached = await loadCachedRecommendations();
          if (cached?.items.length && cached.fingerprint === recommendationsFingerprint(stats)) {
            showItems(cached.items);
            startAniHubBatch();
            return;
          }
        }

        if (stats.catalog === 0 && taste > 0) {
          setProgress('Каталог порожній — підтягую перші сторінки AniTube…');
          await syncCatalogIncremental({
            maxPages: 8,
            onProgress: (p) => setProgress(p.message),
          });
        }

        setProgress('Будую рекомендації…');
        let recs = await buildRecommendations();
        showItems(recs);

        if (rebuild && (stats.watching > 0 || stats.completed > 0)) {
          const read = await enrichFromWatchHistory({
            maxWatching: 25,
            maxCompleted: 25,
            onProgress: (done, total, name) => {
              setProgress(`Читаю жанри: ${done} з ${total} · ${name}`);
            },
          });
          if (read > 0) {
            recs = await buildRecommendations();
            showItems(recs);
          }
        }

        await updateCachedRecommendations(recs);
        startAniHubBatch();
      } catch (e) {
        setError(describeSiteError(errorMessage(e)));
      } finally {
        setProgress(null);
        setLoading(false);
      }
    },
    [showItems],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(false), 0);
    return () => clearTimeout(t);
  }, [load]);

  // Back from «Приховане»: a restored title can return to the list, so rebuild it.
  const hiddenRef = useRef<number | null>(null);
  const refreshHidden = useCallback(async () => {
    const before = hiddenRef.current;
    const count = await countHiddenRecommendations();
    hiddenRef.current = count;
    setHiddenCount(count);
    return before != null && count < before;
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refreshHidden()
        .then((restored) => (restored ? load(false) : undefined))
        .catch(() => undefined);
    }, [refreshHidden, load]),
  );

  /** Stable, so a card re-renders only when it changes itself. */
  const actions = useMemo(() => {
    const replaceItems = async (next: Recommendation[]) => {
      showItems(next);
      await updateCachedRecommendations(next);
    };
    const remove = (url: string) => replaceItems(itemsRef.current.filter((i) => i.url !== url));

    /** One card action at a time (its buttons show busy); failures become an alert. */
    const run = async (item: Recommendation, action: () => Promise<void>) => {
      setBusyUrl(item.url);
      try {
        await action();
      } catch (e) {
        Alert.alert('Не вдалося', describeSiteError(errorMessage(e)));
      } finally {
        setBusyUrl(null);
      }
    };

    const undoHide = (item: Recommendation, index: number) =>
      run(item, async () => {
        await unhideRecommendation(item.url);
        const next = itemsRef.current.filter((i) => i.url !== item.url);
        next.splice(Math.max(0, index), 0, item);
        await replaceItems(next);
        await refreshHidden();
      });

    return {
      plan: (item: Recommendation) =>
        run(item, async () => {
          await addTitleByUrl(item.url, { status: 'planned' });
          void recordRecFeedback(item, 1).catch(() => undefined);
          await remove(item.url);
        }),
      watch: (item: Recommendation) =>
        run(item, async () => {
          const title = await addTitleByUrl(item.url, { status: 'watching' });
          void recordRecFeedback(item, 1).catch(() => undefined);
          openWatch({ titleId: title.id, url: title.anitube_url, name: title.name });
          await remove(item.url);
        }),
      hide: (item: Recommendation) =>
        run(item, async () => {
          const index = itemsRef.current.findIndex((i) => i.url === item.url);
          await hideRecommendation(item.url, item.name);
          await recordRecFeedback(item, 0).catch(() => undefined);
          await remove(item.url);
          await refreshHidden();
          show({
            key: `hide-${item.url}`,
            message: `«${item.name}» приховано`,
            actionLabel: 'Скасувати',
            onAction: () => void undoHide(item, index),
          });
        }),
    };
  }, [showItems, refreshHidden, show]);

  return { items, loading, progress, error, tasteCount, hiddenCount, busyUrl, load, actions };
}

export type RecommendationActions = ReturnType<typeof useRecommendations>['actions'];
