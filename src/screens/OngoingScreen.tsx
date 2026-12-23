import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { TitleActionsSheet } from '../components/TitleActionsSheet';
import { TitleCard } from '../components/TitleCard';
import { STATUS_LABELS } from '../anitube/lists';
import {
  deleteTitle,
  healPlaceholderTitles,
  listContinueWatching,
  listTitles,
  setNotifyMuted,
  setTitleStatus,
  setWatchedEpisode,
} from '../db/database';
import type { TitleRow, TitleStatus } from '../db/types';
import { openWatch } from '../navigation/watch';
import { checkAllTitlesForUpdates, type UpdateResult } from '../services/updater';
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
  { key: 'watching', label: 'Переглядаю' },
  { key: 'planned', label: 'Заплановано' },
  { key: 'completed', label: 'Переглянуто' },
  { key: 'on_hold', label: 'Відкладено' },
  { key: 'dropped', label: 'Покинуто' },
  { key: 'favorites', label: 'Улюблені' },
  { key: 'all', label: 'Усі' },
];

function fetchList(filter: Filter): Promise<TitleRow[]> {
  return filter === 'continue' ? listContinueWatching() : listTitles(filter);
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

/** Heal legacy placeholder names once per app session, not on every list load. */
let healOnce: Promise<unknown> | null = null;

const Separator = () => <View style={{ height: spacing.sm }} />;

export function OngoingScreen() {
  const [filter, setFilter] = useState<Filter>('watching');
  const [titles, setTitles] = useState<TitleRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errors, setErrors] = useState<UpdateResult['errors']>([]);
  const [sheetTitle, setSheetTitle] = useState<TitleRow | null>(null);

  const load = useCallback(async () => {
    setTitles(await fetchList(filter));
  }, [filter]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return titles;
    return titles.filter((item) => item.name.toLowerCase().includes(q));
  }, [query, titles]);

  // Reload on focus (e.g. back from the player: NEW badge + progress) and on filter change.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      healOnce ??= healPlaceholderTitles().catch(() => 0);
      void healOnce
        .then(() => fetchList(filter))
        .then((rows) => {
          // Ignore a slow response for a filter the user already left.
          if (cancelled) return;
          setTitles(rows);
          setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [filter]),
  );

  const selectFilter = (next: Filter) => {
    if (next === filter) return;
    setLoading(true);
    setFilter(next);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    setErrors([]);
    setStatusText('Перевіряю оновлення…');
    try {
      const result = await checkAllTitlesForUpdates({ notify: false });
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
    } finally {
      setRefreshing(false);
    }
  };

  // WatchScreen marks the title seen; the list reloads when this tab regains focus.
  const openTitle = (item: TitleRow) => {
    openWatch({
      titleId: item.id,
      url: item.anitube_url,
      name: item.name,
    });
  };

  /** Apply a change, then refresh both the list and the open sheet. */
  const updateSheet = async (change: (t: TitleRow) => Promise<Partial<TitleRow>>) => {
    const current = sheetTitle;
    if (!current) return;
    const patch = await change(current);
    setSheetTitle({ ...current, ...patch });
    await load();
  };

  const confirmDelete = () => {
    const current = sheetTitle;
    if (!current) return;
    Alert.alert('Видалити?', `«${current.name}» буде прибрано з усіх списків.`, [
      { text: 'Скасувати', style: 'cancel' },
      {
        text: 'Видалити',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await deleteTitle(current.id);
            setSheetTitle(null);
            await load();
          })();
        },
      },
    ]);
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

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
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
            />
          }
          ListEmptyComponent={
            <Text style={styles.empty}>
              {query.trim()
                ? 'Нічого не знайдено в цьому списку.'
                : filter === 'continue'
                  ? 'Немає непереглянутих серій. Відмічайте прогрес у плеєрі або довгим натисканням на тайтл.'
                  : 'Порожньо для цього статусу. Імпортуйте списки з вкладки «Акаунт» або додайте тайтл вручну.'}
            </Text>
          }
          renderItem={({ item }) => (
            <TitleCard
              name={item.name}
              posterUrl={item.poster_url}
              subtitle={subtitleFor(item)}
              badge={item.has_unread ? 'NEW' : null}
              onPress={() => openTitle(item)}
              onLongPress={() => setSheetTitle(item)}
            />
          )}
          ItemSeparatorComponent={Separator}
        />
      )}

      <TitleActionsSheet
        title={sheetTitle}
        onClose={() => setSheetTitle(null)}
        onSetStatus={(status) =>
          void updateSheet(async (t) => {
            await setTitleStatus(t.id, status);
            return { status };
          })
        }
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
        onDelete={confirmDelete}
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
    height: 40,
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
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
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