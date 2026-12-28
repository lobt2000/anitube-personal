import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { runAniHubMapBatch } from '../anihub/map';
import { ActionToast } from '../components/ActionToast';
import { EmptyState } from '../components/EmptyState';
import { ListSeparator } from '../components/ListSeparator';
import {
  countRecFilters,
  NO_REC_FILTERS,
  RecFilterSheet,
  type RecFilters,
} from '../components/RecFilterSheet';
import { SkeletonList } from '../components/SkeletonCard';
import { TitleCard } from '../components/TitleCard';
import {
  countHiddenRecommendations,
  hideRecommendation,
  unhideRecommendation,
} from '../db/database';
import { useToast } from '../hooks/useToast';
import { compareUk } from '../lib/collate';
import { describeSiteError, errorMessage } from '../lib/errorMessage';
import { openWatch } from '../navigation/watch';
import { ensureBundledCatalogImported } from '../services/catalogBootstrap';
import { syncCatalogIncremental } from '../services/catalogSync';
import {
  buildRecommendations,
  countHistorySources,
  enrichFromWatchHistory,
  invalidateRecommendationsCache,
  loadCachedRecommendations,
  recommendationsFingerprint,
  recordRecFeedback,
  updateCachedRecommendations,
  warmMalRecommendations,
  type Recommendation,
} from '../services/recommendations';
import { topByCount } from '../services/recommendationScoring';
import { addTitleByUrl } from '../services/updater';
import { colors, spacing } from '../theme';

const COLD_START_THRESHOLD = 3;
const TOP_GENRE_CHIPS = 16;

export function ForYouScreen() {
  const aniHubBatchStarted = useRef(false);
  const [items, setItems] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [enriching, setEnriching] = useState(false);
  const [busyUrl, setBusyUrl] = useState<string | null>(null);
  /** What the running build is doing; null when it is done. */
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Titles in the lists the recommendations are based on (null before the first count). */
  const [tasteCount, setTasteCount] = useState<number | null>(null);
  const [filters, setFilters] = useState<RecFilters>(NO_REC_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hiddenCount, setHiddenCount] = useState(0);
  const { toast, show, hide } = useToast();

  const itemsRef = useRef<Recommendation[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const startAniHubBatch = useCallback(() => {
    if (aniHubBatchStarted.current) return;
    aniHubBatchStarted.current = true;
    // Map a few more titles to AniHub/MAL, then pre-fetch MAL "also liked" lists.
    // Either result changes what the next build can find, so drop the cache.
    void runAniHubMapBatch()
      .then(async ({ mapped, enriched }) => {
        const warmed = await warmMalRecommendations().catch(() => 0);
        if (mapped > 0 || enriched > 0 || warmed > 0) await invalidateRecommendationsCache();
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async (forceRebuild: boolean) => {
    setLoading(true);
    setError(null);
    try {
      await ensureBundledCatalogImported();

      const stats = await countHistorySources();
      const fingerprint = recommendationsFingerprint(stats);
      setTasteCount(stats.watching + stats.completed + stats.planned);

      if (!forceRebuild) {
        const cached = await loadCachedRecommendations();
        if (cached && cached.fingerprint === fingerprint && cached.items.length > 0) {
          setItems(cached.items);
          startAniHubBatch();
          return;
        }
      }

      if (stats.catalog === 0 && (stats.watching > 0 || stats.completed > 0 || stats.planned > 0)) {
        setEnriching(true);
        setProgress('Каталог порожній — підтягую перші сторінки AniTube…');
        await syncCatalogIncremental({
          maxPages: 8,
          onProgress: (p) => setProgress(p.message),
        });
        setEnriching(false);
      }

      setProgress('Будую рекомендації…');
      let recs = await buildRecommendations();
      setItems(recs);

      if (forceRebuild && (stats.watching > 0 || stats.completed > 0)) {
        setEnriching(true);
        setProgress('Перевіряю «Схоже аніме» на AniTube…');
        await enrichFromWatchHistory({
          maxWatching: 25,
          maxCompleted: 25,
          onProgress: (done, total, name) => {
            setProgress(`Схоже аніме: ${done} з ${total} · ${name}`);
          },
        });
        setEnriching(false);
        recs = await buildRecommendations();
      }

      setItems(recs);
      await updateCachedRecommendations(recs);
      startAniHubBatch();
    } catch (e) {
      setError(describeSiteError(errorMessage(e)));
    } finally {
      setProgress(null);
      setEnriching(false);
      setLoading(false);
    }
  }, [startAniHubBatch]);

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

  const genreChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const g of item.categories) {
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
    return topByCount(counts, TOP_GENRE_CHIPS);
  }, [items]);

  const typeChips = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.animeType) set.add(item.animeType);
    }
    return [...set].sort(compareUk);
  }, [items]);

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (filters.ongoingOnly && item.completion !== 'ongoing') return false;
      if (filters.genre && !item.categories.includes(filters.genre)) return false;
      if (filters.type && item.animeType !== filters.type) return false;
      return true;
    });
  }, [items, filters]);

  const replaceItems = async (next: Recommendation[]) => {
    itemsRef.current = next;
    setItems(next);
    await updateCachedRecommendations(next);
  };

  const removeFromList = (url: string) =>
    replaceItems(itemsRef.current.filter((i) => i.url !== url));

  /** Preview only — do not add to any list. Use «В план» / «Дивлюсь» to track. */
  const openPreview = (item: Recommendation) => {
    openWatch({
      titleId: null,
      url: item.url,
      name: item.name,
    });
  };

  /** One card action at a time (its buttons show busy); failures become an alert. */
  const runOnItem = async (item: Recommendation, action: () => Promise<void>) => {
    setBusyUrl(item.url);
    try {
      await action();
    } catch (error) {
      Alert.alert('Помилка', errorMessage(error));
    } finally {
      setBusyUrl(null);
    }
  };

  const addToPlanned = (item: Recommendation) =>
    runOnItem(item, async () => {
      await addTitleByUrl(item.url, { status: 'planned' });
      void recordRecFeedback(item, 1).catch(() => undefined);
      await removeFromList(item.url);
    });

  const addWatchingAndOpen = (item: Recommendation) =>
    runOnItem(item, async () => {
      const title = await addTitleByUrl(item.url, { status: 'watching' });
      void recordRecFeedback(item, 1).catch(() => undefined);
      openWatch({
        titleId: title.id,
        url: title.anitube_url,
        name: title.name,
      });
      await removeFromList(item.url);
    });

  const dismissItem = (item: Recommendation) =>
    runOnItem(item, async () => {
      const index = itemsRef.current.findIndex((i) => i.url === item.url);
      await hideRecommendation(item.url, item.name);
      await recordRecFeedback(item, 0).catch(() => undefined);
      await removeFromList(item.url);
      await refreshHidden();
      show({
        key: `hide-${item.url}`,
        message: `«${item.name}» приховано`,
        actionLabel: 'Скасувати',
        onAction: () => void undoDismiss(item, index),
      });
    });

  const undoDismiss = (item: Recommendation, index: number) =>
    runOnItem(item, async () => {
      await unhideRecommendation(item.url);
      const next = itemsRef.current.filter((i) => i.url !== item.url);
      next.splice(Math.max(0, index), 0, item);
      await replaceItems(next);
      await refreshHidden();
    });

  if (loading && items.length === 0) {
    return (
      <View style={styles.container}>
        {progress ? <Text style={styles.info}>{progress}</Text> : null}
        <SkeletonList />
      </View>
    );
  }

  const activeFilters = countRecFilters(filters);
  const building = loading || enriching;

  return (
    <View style={styles.container}>
      <View style={styles.toolbar}>
        <Pressable
          style={[styles.toolBtn, activeFilters > 0 && styles.toolBtnActive]}
          onPress={() => setFiltersOpen(true)}
          accessibilityRole="button"
        >
          <Ionicons name="options-outline" size={16} color={colors.text} />
          <Text style={styles.toolText}>
            {activeFilters ? `Фільтри · ${activeFilters}` : 'Фільтри'}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.toolBtn, building && styles.disabled]}
          disabled={building}
          onPress={() => void load(true)}
          accessibilityRole="button"
        >
          <Ionicons name="refresh" size={16} color={colors.text} />
          <Text style={styles.toolText}>{building ? 'Оновлення…' : 'Оновити'}</Text>
        </Pressable>
        {hiddenCount ? (
          <Pressable
            style={[styles.toolBtn, styles.toolBtnEnd]}
            onPress={() => router.push('/hidden')}
            accessibilityRole="button"
            accessibilityLabel={`Приховані рекомендації: ${hiddenCount}`}
          >
            <Ionicons name="eye-off-outline" size={16} color={colors.text} />
            <Text style={styles.toolText}>{hiddenCount}</Text>
          </Pressable>
        ) : null}
      </View>

      {progress ? (
        <Text style={styles.info} numberOfLines={1}>
          {progress}
        </Text>
      ) : null}
      {error && items.length ? (
        <Text style={styles.error}>Не вдалося оновити: {error}</Text>
      ) : null}
      {items.length && tasteCount != null && tasteCount < COLD_START_THRESHOLD ? (
        <Text style={styles.coldStart}>
          Мало записів у списках — імпортуйте більше на «Акаунт», щоб підбір став точнішим.
        </Text>
      ) : null}

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.url}
        contentContainerStyle={filtered.length ? styles.list : styles.emptyContainer}
        ItemSeparatorComponent={ListSeparator}
        ListEmptyComponent={
          items.length ? (
            <EmptyState
              icon="options-outline"
              title="Немає збігів за фільтрами."
              actions={[{ label: 'Скинути фільтри', onPress: () => setFilters(NO_REC_FILTERS) }]}
            />
          ) : error ? (
            <EmptyState
              icon="cloud-offline-outline"
              title={`Не вдалося завантажити рекомендації: ${error}.`}
              actions={[{ label: 'Спробувати ще', onPress: () => void load(false) }]}
            />
          ) : tasteCount === 0 ? (
            <EmptyState
              icon="sparkles-outline"
              title="Рекомендації будуються з ваших списків, а вони поки порожні."
              actions={[
                { label: 'Імпортувати з AniTube', onPress: () => router.navigate('/account') },
                { label: 'Додати тайтл', onPress: () => router.push('/add') },
              ]}
            />
          ) : (
            <EmptyState
              icon="sparkles-outline"
              title="Поки немає що порадити. Спробуйте оновити."
              actions={[{ label: 'Оновити', onPress: () => void load(true) }]}
            />
          )
        }
        renderItem={({ item }) => {
          const busy = busyUrl === item.url;
          return (
            <View style={styles.cardBlock}>
              <TitleCard
                name={item.name}
                posterUrl={item.posterUrl}
                subtitle={busy ? 'Зачекайте…' : item.reason}
                badge={item.hasUkrainianDub ? 'UA' : null}
                onPress={() => openPreview(item)}
              />
              <View style={styles.actions}>
                <Pressable
                  style={[styles.actionBtn, busy && styles.disabled]}
                  disabled={busy}
                  onPress={() => void addWatchingAndOpen(item)}
                >
                  <Text style={styles.actionText}>Дивлюсь</Text>
                </Pressable>
                <Pressable
                  style={[styles.actionBtn, busy && styles.disabled]}
                  disabled={busy}
                  onPress={() => void addToPlanned(item)}
                >
                  <Text style={styles.actionText}>В план</Text>
                </Pressable>
                <Pressable
                  style={[styles.actionBtn, styles.actionDismiss, busy && styles.disabled]}
                  disabled={busy}
                  onPress={() => void dismissItem(item)}
                >
                  <Text style={[styles.actionText, styles.actionDismissText]}>Приховати</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />

      <ActionToast toast={toast} onHide={hide} />
      <RecFilterSheet
        visible={filtersOpen}
        value={filters}
        genres={genreChips}
        types={typeChips}
        matches={filtered.length}
        onChange={setFilters}
        onClose={() => setFiltersOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  coldStart: {
    color: colors.badge,
    fontSize: 13,
    marginBottom: spacing.sm,
    lineHeight: 18,
  },
  info: {
    color: colors.accent,
    fontSize: 12,
    marginBottom: spacing.sm,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  toolBtnActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  toolBtnEnd: {
    marginLeft: 'auto',
  },
  toolText: {
    color: colors.text,
    fontWeight: '600',
    fontSize: 13,
  },
  error: {
    color: colors.danger,
    fontSize: 12,
    marginBottom: spacing.sm,
  },
  disabled: {
    opacity: 0.5,
  },
  cardBlock: {
    gap: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingLeft: 64 + spacing.md,
  },
  actionBtn: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionDismiss: {
    borderColor: colors.danger,
  },
  actionText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  actionDismissText: {
    color: colors.danger,
  },
  list: {
    paddingBottom: spacing.xl,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
