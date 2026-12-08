import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { TitleCard } from '../components/TitleCard';
import { STATUS_LABELS } from '../anitube/lists';
import {
  deleteTitle,
  healPlaceholderTitles,
  listTitles,
  markTitleSeen,
  setTitleStatus,
} from '../db/database';
import type { TitleRow, TitleStatus } from '../db/types';
import { useAppNav } from '../navigation/AppShell';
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

type Filter = TitleStatus | 'all' | 'favorites';

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'watching', label: 'Переглядаю' },
  { key: 'planned', label: 'Заплановано' },
  { key: 'completed', label: 'Переглянуто' },
  { key: 'on_hold', label: 'Відкладено' },
  { key: 'dropped', label: 'Покинуто' },
  { key: 'favorites', label: 'Улюблені' },
  { key: 'all', label: 'Усі' },
];

export function OngoingScreen() {
  const { openWatch } = useAppNav();
  const [filter, setFilter] = useState<Filter>('watching');
  const [titles, setTitles] = useState<TitleRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errors, setErrors] = useState<UpdateResult['errors']>([]);

  const load = useCallback(async () => {
    await healPlaceholderTitles();
    const rows = await listTitles(filter);
    setTitles(rows);
    setLoading(false);
  }, [filter]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return titles;
    return titles.filter((item) => item.name.toLowerCase().includes(q));
  }, [query, titles]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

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

  const openTitle = async (item: TitleRow) => {
    await markTitleSeen(item.id);
    openWatch({
      titleId: item.id,
      url: item.anitube_url,
      name: item.name,
    });
    await load();
  };

  const onLongPress = (item: TitleRow) => {
    Alert.alert(item.name, 'Змінити статус списку', [
      ...(['watching', 'planned', 'completed', 'on_hold', 'dropped'] as TitleStatus[]).map(
        (status) => ({
          text: STATUS_LABELS[status],
          onPress: () => {
            void (async () => {
              await setTitleStatus(item.id, status);
              await load();
            })();
          },
        }),
      ),
      {
        text: 'Видалити',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await deleteTitle(item.id);
            await load();
          })();
        },
      },
      { text: 'Скасувати', style: 'cancel' },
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
              onPress={() => setFilter(item.key)}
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
                : 'Порожньо для цього статусу. Імпортуйте списки з вкладки «Акаунт» або додайте тайтл вручну.'}
            </Text>
          }
          renderItem={({ item }) => {
            const total = item.episodes_total != null ? ` з ${item.episodes_total}` : '';
            const statusLabel = STATUS_LABELS[item.status] ?? item.status;
            return (
              <TitleCard
                name={item.name}
                posterUrl={item.poster_url}
                subtitle={`Серій: ${item.episodes_current}${total} · ${statusLabel}${item.is_favorite ? ' · ★' : ''}`}
                badge={item.has_unread ? 'NEW' : null}
                onPress={() => void openTitle(item)}
                onLongPress={() => onLongPress(item)}
              />
            );
          }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
        />
      )}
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