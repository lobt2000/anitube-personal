import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ListSeparator } from '../components/ListSeparator';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import { SkeletonList } from '../components/SkeletonCard';
import { SortSheet } from '../components/SortSheet';
import { SwipeableTitleRow } from '../components/SwipeableTitleRow';
import { TitleCard } from '../components/TitleCard';
import { STATUS_LABELS } from '../anitube/lists';
import {
  countTitlesByFilter,
  getLastUpdateCheckAt,
  getSetting,
  healPlaceholderTitles,
  listContinueWatching,
  listTitles,
  markTitleSeen,
  setSetting,
  setWatchedEpisode,
  type FilterCounts,
} from '../db/database';
import type { TitleRow } from '../db/types';
import { useTitleActions } from '../hooks/useTitleActions';
import { describeSiteError } from '../lib/errorMessage';
import { DEFAULT_LIST_FILTER, parseListFilter, type ListFilter } from '../lib/listFilter';
import { DEFAULT_LIST_SORT, parseListSort, type ListSort } from '../lib/listSort';
import { formatCheckedAgo } from '../lib/relativeTime';
import { openWatch } from '../navigation/watch';
import { selection, tapLight } from '../services/haptics';
import {
  checkAllTitlesForUpdates,
  subscribeUpdateProgress,
  type UpdateProgress,
  type UpdateResult,
} from '../services/updater';
import { colors, spacing } from '../theme';

/** Everything the screen reads from the database, fetched together. */
async function readScreen(filter: ListFilter, sort: ListSort) {
  const [rows, counts, lastCheck] = await Promise.all([
    filter === 'continue' ? listContinueWatching(sort) : listTitles(filter, sort),
    countTitlesByFilter(),
    getLastUpdateCheckAt(),
  ]);
  return { rows, counts, checkedAgo: formatCheckedAgo(lastCheck, Date.now()) };
}

function subtitleFor(item: TitleRow): string {
  const total = item.episodes_total != null ? ` з ${item.episodes_total}` : '';
  const left = item.episodes_current - (item.watched_episode ?? 0);
  const progress =
    item.watched_episode > 0
      ? ` · переглянуто ${item.watched_episode}${left > 0 ? ` (ще ${left})` : ''}`
      : '';
  const statusLabel = STATUS_LABELS[item.status] ?? item.status;
  return (
    `Серій: ${item.episodes_current}${total}${progress} · ${statusLabel}` +
    (item.is_favorite ? ' · ★' : '') +
    (item.notify_muted ? ' · 🔕' : '')
  );
}

function scanLabel(scan: UpdateProgress): string {
  return scan.total > 0
    ? `Перевіряю оновлення… ${scan.done} з ${scan.total}`
    : 'Перевіряю оновлення…';
}

// WatchScreen marks the title seen; the list reloads when this tab regains focus.
function openTitle(item: TitleRow) {
  openWatch({
    titleId: item.id,
    url: item.anitube_url,
    name: item.name,
  });
}

type RowProps = {
  item: TitleRow;
  onActions(item: TitleRow): void;
  onIncrement(item: TitleRow): Promise<void>;
  onMarkSeen(item: TitleRow): Promise<void>;
};

/**
 * One list row. Memoized with stable callbacks, so typing in the search box or a
 * scan progress tick re-renders the screen without re-rendering every row.
 */
const ListRow = memo(function ListRow({ item, onActions, onIncrement, onMarkSeen }: RowProps) {
  return (
    <SwipeableTitleRow
      title={item}
      onIncrement={() => void onIncrement(item)}
      onMarkSeen={() => void onMarkSeen(item)}
    >
      <TitleCard
        name={item.name}
        posterUrl={item.poster_url}
        subtitle={subtitleFor(item)}
        badge={item.has_unread ? 'NEW' : null}
        onPress={() => openTitle(item)}
        onLongPress={() => onActions(item)}
      />
    </SwipeableTitleRow>
  );
});

/** The pull-to-refresh spinner only acknowledges the pull; progress shows as text. */
const REFRESH_SPINNER_MS = 600;

/** Heal legacy placeholder names once per app session, not on every list load. */
let healOnce: Promise<unknown> | null = null;

/** Half the gap between the buttons on each side, so neighbours' touch areas don't overlap. */
const HEADER_HIT_SLOP = { top: 12, bottom: 12, left: spacing.sm, right: spacing.sm };

function HeaderButton({
  icon,
  label,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={HEADER_HIT_SLOP}
    >
      <Ionicons name={icon} size={28} color={colors.text} />
    </Pressable>
  );
}

function HeaderButtons({ onSort }: { onSort: () => void }) {
  return (
    <View style={styles.headerButtons}>
      <HeaderButton
        icon="time-outline"
        label="Історія переглядів"
        onPress={() => router.push('/history')}
      />
      <HeaderButton icon="swap-vertical" label="Сортування" onPress={onSort} />
      <HeaderButton icon="add" label="Додати тайтл" onPress={() => router.push('/add')} />
    </View>
  );
}

export function OngoingScreen() {
  const [filter, setFilter] = useState<ListFilter>(DEFAULT_LIST_FILTER);
  const [titles, setTitles] = useState<TitleRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errors, setErrors] = useState<UpdateResult['errors']>([]);

  /** null until the saved filter and order are read, so nothing is fetched for the wrong ones. */
  const [sort, setSort] = useState<ListSort | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [counts, setCounts] = useState<FilterCounts | null>(null);
  const [checkedAgo, setCheckedAgo] = useState<string | null>(null);
  const [scan, setScan] = useState<UpdateProgress | null>(null);
  const navigation = useNavigation();

  // Latest filter and sort for reloads that finish late (pull-to-refresh can take a while).
  const current = useRef({ filter, sort });
  useEffect(() => {
    current.current = { filter, sort };
  }, [filter, sort]);

  useEffect(() => {
    void Promise.all([getSetting('list_filter'), getSetting('list_sort')])
      .catch(() => [null, null])
      .then(([savedFilter, savedSort]) => {
        setFilter(parseListFilter(savedFilter));
        setSort(parseListSort(savedSort));
      });
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <HeaderButtons onSort={() => setSortOpen(true)} />,
    });
  }, [navigation]);

  const apply = useCallback((data: Awaited<ReturnType<typeof readScreen>>) => {
    setTitles(data.rows);
    setCounts(data.counts);
    setCheckedAgo(data.checkedAgo);
  }, []);

  const load = useCallback(async () => {
    const { filter, sort } = current.current;
    if (!sort) return;
    const data = await readScreen(filter, sort);
    // The filter or sort may have changed while reading; that change reloads by itself.
    if (current.current.filter === filter && current.current.sort === sort) apply(data);
  }, [apply]);

  const { openActions, offerFinish, removedIds, overlay } = useTitleActions({ reload: load });

  // Any scan (app launch, pull, background) shows its progress; when it ends, NEW badges appear.
  useEffect(() => {
    let running = false;
    return subscribeUpdateProgress((next) => {
      setScan(next);
      if (running && !next) void load().catch(() => undefined);
      running = next != null;
    });
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return titles.filter(
      (item) => !removedIds.has(item.id) && (!q || item.name.toLowerCase().includes(q)),
    );
  }, [query, titles, removedIds]);

  // Reload on focus (e.g. back from the player: NEW badge + progress) and on filter or sort change.
  useFocusEffect(
    useCallback(() => {
      if (!sort) return;
      let cancelled = false;
      healOnce ??= healPlaceholderTitles().catch(() => 0);
      void healOnce
        .then(() => readScreen(filter, sort))
        .then((data) => {
          // Ignore a slow response for a filter the user already left.
          if (cancelled) return;
          apply(data);
          setLoading(false);
        })
        .catch(() => {
          // Keep the current rows rather than leaving the skeleton up.
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [filter, sort, apply]),
  );

  const selectFilter = (next: ListFilter) => {
    if (next === filter) return;
    selection();
    setLoading(true);
    setFilter(next);
    void setSetting('list_filter', next).catch(() => undefined);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    setErrors([]);
    setStatusText(null);
    // Joins a scan already running (e.g. the one started at app launch).
    const scanDone = checkAllTitlesForUpdates({ notify: false });
    // A scan can take minutes; the line under the search box counts it instead of the spinner.
    await Promise.race([
      scanDone.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, REFRESH_SPINNER_MS)),
    ]);
    setRefreshing(false);
    try {
      const result = await scanDone;
      await load();
      const total = result.checked + result.errors.length;
      // Titles with a new episode, or with one in the user's dub.
      const fresh = new Set([...result.updated, ...result.dubs].map((u) => u.title.id)).size;
      if (fresh && result.errors.length) {
        setStatusText(`Нові серії: ${fresh}. Помилок: ${result.errors.length}`);
      } else if (fresh) {
        setStatusText(`Нові серії: ${fresh}`);
      } else if (result.errors.length) {
        setStatusText(`Перевірено ${result.checked} з ${total}. Помилок: ${result.errors.length}`);
      } else {
        setStatusText('Без нових серій');
      }
      setErrors(result.errors);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Помилка оновлення');
    }
  };

  const selectSort = (next: ListSort) => {
    setSortOpen(false);
    setSort(next);
    void setSetting('list_sort', next).catch(() => undefined);
  };

  const patchRow = useCallback((id: number, patch: Partial<TitleRow>) => {
    setTitles((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }, []);

  /** The numbers on the filter chips, after a change that leaves the rows in place. */
  const refreshCounts = useCallback(async () => {
    const next = await countTitlesByFilter().catch(() => null);
    if (next) setCounts(next);
  }, []);

  /** Episode being written per title, so a second quick swipe counts on top of the first. */
  const pendingEpisodes = useRef(new Map<number, number>());

  // Swipes patch the row in place; re-sorting and filtering wait for the next reload.
  const incrementEpisode = useCallback(
    async (item: TitleRow) => {
      tapLight();
      const pending = pendingEpisodes.current;
      const next = (pending.get(item.id) ?? item.watched_episode) + 1;
      pending.set(item.id, next);
      try {
        const watched_episode = await setWatchedEpisode(item.id, next);
        patchRow(item.id, { watched_episode });
        offerFinish({ ...item, watched_episode });
        void refreshCounts();
      } finally {
        if (pending.get(item.id) === next) pending.delete(item.id);
      }
    },
    [patchRow, offerFinish, refreshCounts],
  );

  const markSeen = useCallback(
    async (item: TitleRow) => {
      tapLight();
      await markTitleSeen(item.id);
      patchRow(item.id, { has_unread: 0 });
      void refreshCounts();
    },
    [patchRow, refreshCounts],
  );

  const renderItem = useCallback(
    ({ item }: { item: TitleRow }) => (
      <ListRow
        item={item}
        onActions={openActions}
        onIncrement={incrementEpisode}
        onMarkSeen={markSeen}
      />
    ),
    [openActions, incrementEpisode, markSeen],
  );

  const listHeader =
    statusText || errors.length ? (
      <View style={styles.listHeader}>
        {statusText ? <Text style={styles.status}>{statusText}</Text> : null}
        {errors.length ? (
          <View style={styles.errors}>
            {errors.slice(0, 8).map((err) => (
              <Text key={err.url} style={styles.errorLine}>
                {err.name}: {describeSiteError(err.message)}
              </Text>
            ))}
            {errors.length > 8 ? (
              <Text style={styles.errorLine}>і ще {errors.length - 8}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
    ) : undefined;

  return (
    <View style={styles.container}>
      <FilterBar value={filter} counts={counts} onSelect={selectFilter} />

      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Пошук у списку"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        style={styles.search}
      />

      {scan ? (
        <Text style={[styles.checkedAgo, styles.scanning]}>{scanLabel(scan)}</Text>
      ) : checkedAgo ? (
        <Text style={styles.checkedAgo}>{checkedAgo}</Text>
      ) : null}

      {loading ? (
        <SkeletonList />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={visible.length ? styles.list : styles.emptyContainer}
          ListHeaderComponent={listHeader}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.accent}
              // Android ignores tintColor; without these the spinner is a bare white disc.
              colors={[colors.accent]}
              progressBackgroundColor={colors.surface}
            />
          }
          ListEmptyComponent={
            query.trim() ? (
              <Text style={styles.empty}>Нічого не знайдено в цьому списку.</Text>
            ) : (counts?.all ?? 0) <= removedIds.size ? (
              <EmptyState
                icon="albums-outline"
                title="Ще нічого немає"
                actions={[
                  { label: 'Імпортувати з AniTube', onPress: () => router.navigate('/account') },
                  { label: 'Додати тайтл', onPress: () => router.push('/add') },
                ]}
              />
            ) : (
              <EmptyState
                icon="albums-outline"
                title={
                  filter === 'continue'
                    ? 'Немає непереглянутих серій. Відмічайте прогрес у плеєрі або довгим натисканням на тайтл.'
                    : filter === 'favorites'
                      ? 'Поки немає улюблених. Натисніть і тримайте тайтл, щоб додати ★.'
                      : 'Порожньо для цього статусу. Імпортуйте списки з вкладки «Акаунт» або додайте тайтл вручну.'
                }
              />
            )
          }
          renderItem={renderItem}
          ItemSeparatorComponent={ListSeparator}
        />
      )}

      <SortSheet
        visible={sortOpen}
        value={sort ?? DEFAULT_LIST_SORT}
        onSelect={selectSort}
        onClose={() => setSortOpen(false)}
      />

      {overlay}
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
  search: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: spacing.sm,
    fontSize: 15,
    flexShrink: 0,
  },
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginRight: spacing.lg,
  },
  checkedAgo: {
    color: colors.textMuted,
    fontSize: 12,
    marginBottom: spacing.sm,
  },
  scanning: {
    color: colors.accent,
  },
  listHeader: {
    marginBottom: spacing.sm,
  },
  errors: {
    gap: 4,
  },
  errorLine: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 16,
  },
  list: {
    paddingBottom: spacing.xl,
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
  status: {
    color: colors.accent,
    marginBottom: spacing.sm,
    fontSize: 13,
  },
});