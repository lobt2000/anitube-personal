import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { runAniHubMapBatch } from '../anihub/map';
import { TitleCard } from '../components/TitleCard';
import { hideRecommendation } from '../db/database';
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
  saveRecommendationsCache,
  updateCachedRecommendations,
  warmMalRecommendations,
  type HistorySourceStats,
  type Recommendation,
} from '../services/recommendations';
import { addTitleByUrl } from '../services/updater';
import { colors, spacing } from '../theme';

const COLD_START_THRESHOLD = 3;
const TOP_GENRE_CHIPS = 8;

const Separator = () => <View style={{ height: spacing.sm }} />;

type CompletionFilter = 'all' | 'ongoing';

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
    >
      <Text
        style={[styles.chipText, active && styles.chipTextActive]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function formatBuiltAt(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('uk-UA', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function ForYouScreen() {
  const aniHubBatchStarted = useRef(false);
  const [items, setItems] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [enriching, setEnriching] = useState(false);
  const [busyUrl, setBusyUrl] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [coldStart, setColdStart] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [completionFilter, setCompletionFilter] = useState<CompletionFilter>('all');
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string | null>(null);

  const itemsRef = useRef<Recommendation[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const applyStatsBanner = useCallback(
    (stats: HistorySourceStats, count: number, cachedAt?: string) => {
      const tasteCount = stats.watching + stats.completed + stats.planned;
      setColdStart(tasteCount < COLD_START_THRESHOLD);
      const base = `Переглядаю ${stats.watching}, Переглянуто ${stats.completed}, Заплановано ${stats.planned} · показ ${count}`;
      setInfo(cachedAt ? `${base} · з кешу (${formatBuiltAt(cachedAt)})` : base);
    },
    [],
  );

  const persistAndShow = useCallback(
    async (recs: Recommendation[]) => {
      setItems(recs);
      setFromCache(false);
      const stats = await countHistorySources();
      await saveRecommendationsCache(recs, recommendationsFingerprint(stats));
      applyStatsBanner(stats, recs.length);
    },
    [applyStatsBanner],
  );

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
    try {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setInfo(boot.reason);

      const stats = await countHistorySources();
      const fingerprint = recommendationsFingerprint(stats);
      applyStatsBanner(stats, 0);

      if (!forceRebuild) {
        const cached = await loadCachedRecommendations();
        if (cached && cached.fingerprint === fingerprint && cached.items.length > 0) {
          setItems(cached.items);
          setFromCache(true);
          applyStatsBanner(stats, cached.items.length, cached.builtAt);
          startAniHubBatch();
          return;
        }
      }

      if (stats.catalog === 0 && (stats.watching > 0 || stats.completed > 0 || stats.planned > 0)) {
        setEnriching(true);
        setInfo('Каталог порожній — підтягую перші сторінки AniTube…');
        await syncCatalogIncremental({
          maxPages: 8,
          onProgress: (p) => setInfo(p.message),
        });
        setEnriching(false);
      }

      setInfo('Будую рекомендації з каталогу…');
      let recs = await buildRecommendations();
      setItems(recs);

      if (forceRebuild && (stats.watching > 0 || stats.completed > 0)) {
        setEnriching(true);
        setInfo('Додатково пробую AniTube «Схоже»…');
        await enrichFromWatchHistory({
          maxWatching: 25,
          maxCompleted: 25,
          onProgress: (done, total, name) => {
            setInfo(`Схоже (бонус): ${done}/${total} · ${name}`);
          },
        });
        setEnriching(false);
        recs = await buildRecommendations();
      }

      await persistAndShow(recs);
      startAniHubBatch();
    } catch (error) {
      setInfo(
        error instanceof Error
          ? `Помилка рекомендацій: ${error.message}`
          : 'Помилка рекомендацій',
      );
    } finally {
      setEnriching(false);
      setLoading(false);
    }
  }, [startAniHubBatch, applyStatsBanner, persistAndShow]);

  useEffect(() => {
    const t = setTimeout(() => void load(false), 0);
    return () => clearTimeout(t);
  }, [load]);

  const genreChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const g of item.categories) {
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'uk'))
      .slice(0, TOP_GENRE_CHIPS)
      .map(([g]) => g);
  }, [items]);

  const typeChips = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.animeType) set.add(item.animeType);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'uk'));
  }, [items]);

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (completionFilter === 'ongoing' && item.completion !== 'ongoing') return false;
      if (genreFilter && !item.categories.includes(genreFilter)) return false;
      if (typeFilter && item.animeType !== typeFilter) return false;
      return true;
    });
  }, [items, completionFilter, genreFilter, typeFilter]);

  const removeFromList = async (url: string) => {
    const next = itemsRef.current.filter((i) => i.url !== url);
    itemsRef.current = next;
    setItems(next);
    await updateCachedRecommendations(next);
  };

  /** Preview only — do not add to any list. Use «В план» / «Дивлюсь» to track. */
  const openPreview = (item: Recommendation) => {
    openWatch({
      titleId: null,
      url: item.url,
      name: item.name,
    });
  };

  const addToPlanned = async (item: Recommendation) => {
    setBusyUrl(item.url);
    try {
      await addTitleByUrl(item.url, { status: 'planned' });
      void recordRecFeedback(item, 1).catch(() => undefined);
      await removeFromList(item.url);
    } catch (error) {
      Alert.alert('Помилка', error instanceof Error ? error.message : String(error));
    } finally {
      setBusyUrl(null);
    }
  };

  const addWatchingAndOpen = async (item: Recommendation) => {
    setBusyUrl(item.url);
    try {
      const title = await addTitleByUrl(item.url, { status: 'watching' });
      void recordRecFeedback(item, 1).catch(() => undefined);
      openWatch({
        titleId: title.id,
        url: title.anitube_url,
        name: title.name,
      });
      await removeFromList(item.url);
    } catch (error) {
      Alert.alert('Помилка', error instanceof Error ? error.message : String(error));
    } finally {
      setBusyUrl(null);
    }
  };

  const dismissItem = async (item: Recommendation) => {
    setBusyUrl(item.url);
    try {
      await hideRecommendation(item.url, item.name);
      void recordRecFeedback(item, 0).catch(() => undefined);
      await removeFromList(item.url);
    } catch (error) {
      Alert.alert('Помилка', error instanceof Error ? error.message : String(error));
    } finally {
      setBusyUrl(null);
    }
  };

  if (loading && items.length === 0) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
        {info ? <Text style={styles.info}>{info}</Text> : null}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.hint}>
        Підбір за вашими списками та ★. Кеш відкриває швидко; «Перерахувати» оновлює з каталогу.
      </Text>
      {coldStart ? (
        <Text style={styles.coldStart}>
          Мало записів у списках — імпортуйте більше на «Акаунт», щоб підбір став точнішим.
        </Text>
      ) : null}
      {info ? <Text style={styles.info}>{info}</Text> : null}

      <View style={styles.toolbar}>
        <Pressable
          style={[styles.refreshBtn, enriching && styles.disabled]}
          disabled={enriching}
          onPress={() => void load(true)}
        >
          <Text style={styles.refreshText}>
            {enriching ? 'Оновлення…' : 'Перерахувати'}
          </Text>
        </Pressable>
        {fromCache ? (
          <Text style={styles.cacheBadge}>кеш</Text>
        ) : null}
      </View>

      <View style={styles.filters}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          <Chip
            label="Усі"
            active={completionFilter === 'all' && !genreFilter && !typeFilter}
            onPress={() => {
              setCompletionFilter('all');
              setGenreFilter(null);
              setTypeFilter(null);
            }}
          />
          <Chip
            label="Онґоїнґ"
            active={completionFilter === 'ongoing'}
            onPress={() =>
              setCompletionFilter((prev) => (prev === 'ongoing' ? 'all' : 'ongoing'))
            }
          />
        </ScrollView>
        {genreChips.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {genreChips.map((g) => (
              <Chip
                key={`g-${g}`}
                label={g}
                active={genreFilter === g}
                onPress={() => setGenreFilter((prev) => (prev === g ? null : g))}
              />
            ))}
          </ScrollView>
        ) : null}
        {typeChips.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {typeChips.map((t) => (
              <Chip
                key={`t-${t}`}
                label={t}
                active={typeFilter === t}
                onPress={() => setTypeFilter((prev) => (prev === t ? null : t))}
              />
            ))}
          </ScrollView>
        ) : null}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.url}
        contentContainerStyle={filtered.length ? undefined : styles.emptyContainer}
        ItemSeparatorComponent={Separator}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {items.length
              ? 'Немає збігів за фільтрами — скиньте чіпи або перерахуйте.'
              : 'Спочатку імпортуйте списки на вкладці «Акаунт», потім натисніть «Перерахувати».'}
          </Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    padding: spacing.lg,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
    padding: spacing.lg,
  },
  hint: {
    color: colors.textMuted,
    marginBottom: spacing.sm,
    lineHeight: 20,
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
  refreshBtn: {
    alignSelf: 'flex-start',
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  refreshText: {
    color: colors.bg,
    fontWeight: '700',
    fontSize: 13,
  },
  cacheBadge: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  disabled: {
    opacity: 0.5,
  },
  filters: {
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 2,
    paddingRight: spacing.sm,
  },
  chip: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.text,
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
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  empty: {
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 22,
  },
});
