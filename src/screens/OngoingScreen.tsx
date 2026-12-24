import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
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
import { SkeletonList } from '../components/SkeletonCard';
import { SortSheet } from '../components/SortSheet';
import { SwipeableTitleRow } from '../components/SwipeableTitleRow';
import { TitleActionsSheet } from '../components/TitleActionsSheet';
import { TitleCard } from '../components/TitleCard';
import { UndoToast } from '../components/UndoToast';
import { LIST_DEFS, STATUS_LABELS } from '../anitube/lists';
import {
  countTitles,
  deleteTitle,
  getLastUpdateCheckAt,
  getSetting,
  healPlaceholderTitles,
  listContinueWatching,
  listTitles,
  markTitleSeen,
  setNotifyMuted,
  setSetting,
  setWatchedEpisode,
} from '../db/database';
import type { TitleRow, TitleStatus } from '../db/types';
import { DEFAULT_LIST_SORT, parseListSort, type ListSort } from '../lib/listSort';
import { createPendingDeletes } from '../lib/pendingDeletes';
import { formatCheckedAgo } from '../lib/relativeTime';
import { openWatch } from '../navigation/watch';
import { selection, tapLight } from '../services/haptics';
import { changeTitleStatus } from '../services/siteSync';
import {
  checkAllTitlesForUpdates,
  subscribeUpdateProgress,
  type UpdateProgress,
  type UpdateResult,
} from '../services/updater';
import { colors, spacing } from '../theme';

function formatCheckError(message: string): string {
  const http = message.match(/^HTTP (\d+)/);
  if (http) {
    const code = http[1];
    if (code === '403' || code === '429' || code === '503') {
      return `AniTube заблокував запит (HTTP ${code})`;
    }
    return `сторінка недоступна (HTTP ${code})`;
  }
  if (/Could not parse anime title/i.test(message)) {
    return 'сторінку відкрито, але назву не вдалося прочитати';
  }
  if (/network request failed|failed to fetch|network error|timeout|aborted/i.test(message)) {
    return 'немає зв’язку з AniTube';
  }
  return message.length > 90 ? `${message.slice(0, 90)}…` : message;
}

type Filter = TitleStatus | 'all' | 'favorites' | 'continue';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'continue', label: 'Продовжити' },
  ...LIST_DEFS.map((d) => ({ key: d.status, label: d.label })),
  { key: 'favorites', label: 'Улюблені' },
  { key: 'all', label: 'Усі' },
];

function fetchList(filter: Filter, sort: ListSort): Promise<TitleRow[]> {
  return filter === 'continue' ? listContinueWatching(sort) : listTitles(filter, sort);
}

/** Everything the screen reads from the database, fetched together. */
async function readScreen(filter: Filter, sort: ListSort) {
  const [rows, total, lastCheck] = await Promise.all([
    fetchList(filter, sort),
    countTitles(),
    getLastUpdateCheckAt(),
  ]);
  return { rows, total, checkedAgo: formatCheckedAgo(lastCheck, Date.now()) };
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

/** How long a delete can be undone; the toast is visible for the same time. */
const UNDO_DELAY_MS = 5000;

/** The pull-to-refresh spinner only acknowledges the pull; progress shows as text. */
const REFRESH_SPINNER_MS = 600;

/** Heal legacy placeholder names once per app session, not on every list load. */
let healOnce: Promise<unknown> | null = null;

function HeaderButtons({ onSort }: { onSort: () => void }) {
  return (
    <View style={styles.headerButtons}>
      <Pressable
        onPress={onSort}
        accessibilityLabel="Сортування"
        accessibilityRole="button"
        hitSlop={12}
      >
        <Ionicons name="swap-vertical" size={28} color={colors.text} />
      </Pressable>
      <Pressable
        onPress={() => router.push('/add')}
        accessibilityLabel="Додати тайтл"
        accessibilityRole="button"
        hitSlop={12}
      >
        <Ionicons name="add" size={28} color={colors.text} />
      </Pressable>
    </View>
  );
}

export function OngoingScreen() {
  const [filter, setFilter] = useState<Filter>('watching');
  const [titles, setTitles] = useState<TitleRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errors, setErrors] = useState<UpdateResult['errors']>([]);
  const [sheetTitle, setSheetTitle] = useState<TitleRow | null>(null);

  /** null until the saved order is read, so the list is never fetched in the wrong one. */
  const [sort, setSort] = useState<ListSort | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [checkedAgo, setCheckedAgo] = useState<string | null>(null);
  const [scan, setScan] = useState<UpdateProgress | null>(null);
  const navigation = useNavigation();

  // Latest filter and sort for reloads that finish late (pull-to-refresh can take a while).
  const current = useRef({ filter, sort });
  useEffect(() => {
    current.current = { filter, sort };
  }, [filter, sort]);

  useEffect(() => {
    void getSetting('list_sort')
      .then(parseListSort)
      .catch(() => DEFAULT_LIST_SORT)
      .then(setSort);
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <HeaderButtons onSort={() => setSortOpen(true)} />,
    });
  }, [navigation]);

  const apply = useCallback((data: Awaited<ReturnType<typeof readScreen>>) => {
    setTitles(data.rows);
    setTotalCount(data.total);
    setCheckedAgo(data.checkedAgo);
  }, []);

  const load = useCallback(async () => {
    const { filter, sort } = current.current;
    if (!sort) return;
    const data = await readScreen(filter, sort);
    // The filter or sort may have changed while reading; that change reloads by itself.
    if (current.current.filter === filter && current.current.sort === sort) apply(data);
  }, [apply]);

  /** Titles hidden while their delete can still be undone or is being written. */
  const [removedIds, setRemovedIds] = useState<ReadonlySet<number>>(() => new Set());
  const [toast, setToast] = useState<{ id: number; name: string } | null>(null);

  // Any scan (app launch, pull, background) shows its progress; when it ends, NEW badges appear.
  useEffect(() => {
    let running = false;
    return subscribeUpdateProgress((next) => {
      setScan(next);
      if (running && !next) void load().catch(() => undefined);
      running = next != null;
    });
  }, [load]);

  const unhide = useCallback((id: number) => {
    setRemovedIds((ids) => new Set([...ids].filter((other) => other !== id)));
  }, []);

  const [pendingDeletes] = useState(() =>
    createPendingDeletes(async (id) => {
      // Too late to undo from here on.
      setToast((shown) => (shown?.id === id ? null : shown));
      try {
        await deleteTitle(id);
        setTitles((rows) => rows.filter((row) => row.id !== id));
      } finally {
        // Reload before unhiding, so the deleted row can't flash back.
        // (`load` reads the latest filter and sort through a ref, so this copy stays current.)
        await load().catch(() => undefined);
        unhide(id);
      }
    }, UNDO_DELAY_MS),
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

  const selectFilter = (next: Filter) => {
    if (next === filter) return;
    selection();
    setLoading(true);
    setFilter(next);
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
      if (result.updated.length && result.errors.length) {
        setStatusText(`Нові серії: ${result.updated.length}. Помилок: ${result.errors.length}`);
      } else if (result.updated.length) {
        setStatusText(`Нові серії: ${result.updated.length}`);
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
      } finally {
        if (pending.get(item.id) === next) pending.delete(item.id);
      }
    },
    [patchRow],
  );

  const markSeen = useCallback(
    async (item: TitleRow) => {
      tapLight();
      await markTitleSeen(item.id);
      patchRow(item.id, { has_unread: 0 });
    },
    [patchRow],
  );

  const renderItem = useCallback(
    ({ item }: { item: TitleRow }) => (
      <ListRow
        item={item}
        onActions={setSheetTitle}
        onIncrement={incrementEpisode}
        onMarkSeen={markSeen}
      />
    ),
    [incrementEpisode, markSeen],
  );

  /** Apply a change, then refresh both the list and the open sheet. */
  const updateSheet = async (change: (t: TitleRow) => Promise<Partial<TitleRow>>) => {
    const current = sheetTitle;
    if (!current) return;
    const patch = await change(current);
    setSheetTitle({ ...current, ...patch });
    await load();
  };

  const deleteWithUndo = () => {
    const current = sheetTitle;
    if (!current) return;
    setSheetTitle(null);
    pendingDeletes.schedule(current.id);
    setRemovedIds((ids) => new Set(ids).add(current.id));
    setToast({ id: current.id, name: current.name });
  };

  const undoDelete = () => {
    if (!toast) return;
    if (pendingDeletes.cancel(toast.id)) unhide(toast.id);
    setToast(null);
  };

  const listHeader =
    statusText || errors.length ? (
      <View style={styles.listHeader}>
        {statusText ? <Text style={styles.status}>{statusText}</Text> : null}
        {errors.length ? (
          <View style={styles.errors}>
            {errors.slice(0, 8).map((err) => (
              <Text key={err.url} style={styles.errorLine}>
                {err.name}: {formatCheckError(err.message)}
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
      <View style={styles.filters}>
        <FlatList
          horizontal
          data={FILTERS}
          keyExtractor={(item) => item.key}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filtersContent}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => selectFilter(item.key)}
              style={[styles.chip, filter === item.key && styles.chipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === item.key }}
            >
              <Text style={[styles.chipText, filter === item.key && styles.chipTextActive]}>
                {item.label}
              </Text>
            </Pressable>
          )}
        />
      </View>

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
            ) : totalCount <= removedIds.size ? (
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
                    : 'Порожньо для цього статусу. Імпортуйте списки з вкладки «Акаунт» або додайте тайтл вручну.'
                }
              />
            )
          }
          renderItem={renderItem}
          ItemSeparatorComponent={ListSeparator}
        />
      )}

      <UndoToast message={toast ? `«${toast.name}» видалено` : null} onUndo={undoDelete} />

      <SortSheet
        visible={sortOpen}
        value={sort ?? DEFAULT_LIST_SORT}
        onSelect={selectSort}
        onClose={() => setSortOpen(false)}
      />

      <TitleActionsSheet
        title={sheetTitle}
        onClose={() => setSheetTitle(null)}
        onSetStatus={(status) => {
          if (status !== sheetTitle?.status) selection();
          void updateSheet(async (t) => {
            await changeTitleStatus(t.id, status);
            return { status };
          });
        }}
        onToggleMute={() =>
          void updateSheet(async (t) => {
            const muted = !t.notify_muted;
            await setNotifyMuted(t.id, muted);
            return { notify_muted: muted ? 1 : 0 };
          })
        }
        onSetEpisode={(episode) =>
          void updateSheet(async (t) => ({ watched_episode: await setWatchedEpisode(t.id, episode) }))
        }
        onDelete={deleteWithUndo}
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
  filters: {
    flexGrow: 0,
    flexShrink: 0,
    minHeight: 40,
    marginBottom: spacing.sm,
  },
  filtersContent: {
    gap: spacing.sm,
    alignItems: 'center',
    paddingRight: spacing.sm,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.text,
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