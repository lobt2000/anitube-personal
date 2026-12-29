import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ActionToast } from '../components/ActionToast';
import { EmptyState } from '../components/EmptyState';
import { ListSeparator } from '../components/ListSeparator';
import {
  countRecFilters,
  NO_REC_FILTERS,
  RecFilterSheet,
  type RecFilters,
} from '../components/RecFilterSheet';
import { RecommendationCard } from '../components/RecommendationCard';
import { listContent, screenStyles } from '../components/screenStyles';
import { SkeletonList } from '../components/SkeletonCard';
import { useRecommendations } from '../hooks/useRecommendations';
import { useToast } from '../hooks/useToast';
import { compareUk } from '../lib/collate';
import { topByCount } from '../services/recommendationScoring';
import type { Recommendation } from '../services/recommendationStore';
import { colors, spacing } from '../theme';

const COLD_START_THRESHOLD = 3;
const TOP_GENRE_CHIPS = 16;

export function ForYouScreen() {
  const { toast, show, hide } = useToast();
  const { items, loading, progress, error, tasteCount, hiddenCount, busyUrl, load, actions } =
    useRecommendations(show);
  const [filters, setFilters] = useState<RecFilters>(NO_REC_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);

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

  const renderItem = useCallback(
    ({ item }: { item: Recommendation }) => (
      <RecommendationCard item={item} busy={busyUrl === item.url} actions={actions} />
    ),
    [busyUrl, actions],
  );

  if (loading && items.length === 0) {
    return (
      <View style={screenStyles.container}>
        {progress ? <Text style={styles.info}>{progress}</Text> : null}
        <SkeletonList />
      </View>
    );
  }

  const activeFilters = countRecFilters(filters);

  return (
    <View style={screenStyles.container}>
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
          style={[styles.toolBtn, loading && styles.disabled]}
          disabled={loading}
          onPress={() => void load(true)}
          accessibilityRole="button"
        >
          <Ionicons name="refresh" size={16} color={colors.text} />
          <Text style={styles.toolText}>{loading ? 'Оновлення…' : 'Оновити'}</Text>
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
        contentContainerStyle={listContent(filtered)}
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
        renderItem={renderItem}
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
});
