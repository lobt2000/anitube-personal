import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';
import { EmptyState } from '../components/EmptyState';
import { ListSeparator } from '../components/ListSeparator';
import { SkeletonList } from '../components/SkeletonCard';
import { TitleCard } from '../components/TitleCard';
import { listHistory, type HistoryListItem } from '../db/database';
import { useTitleActions } from '../hooks/useTitleActions';
import { groupHistory } from '../lib/historyDays';
import { leftOffLabel } from '../lib/progress';
import { openWatch } from '../navigation/watch';
import { colors, spacing } from '../theme';

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
}

/** Opened titles by day, latest first; one row per title. */
export function HistoryScreen() {
  // `now` is read together with the rows (keeps render pure).
  const [data, setData] = useState<{ items: HistoryListItem[]; now: number } | null>(null);

  const load = useCallback(async () => {
    const items = await listHistory();
    setData({ items, now: Date.now() });
  }, []);

  const { openActions, removedIds, overlay } = useTitleActions({ reload: load, inHistory: true });

  // Reload on focus: the title just opened in the player moves to the top.
  useFocusEffect(
    useCallback(() => {
      // Nothing to show is better than a skeleton that never ends.
      void load().catch(() => setData((shown) => shown ?? { items: [], now: Date.now() }));
    }, [load]),
  );

  const days = useMemo(
    () =>
      data
        ? groupHistory(
            data.items.filter((item) => !removedIds.has(item.id)),
            data.now,
          )
        : [],
    [data, removedIds],
  );

  return (
    <View style={styles.container}>
      {data ? (
        <SectionList
          sections={days}
          keyExtractor={(item) => String(item.id)}
          stickySectionHeadersEnabled
          contentContainerStyle={days.length ? styles.list : styles.emptyContainer}
          ItemSeparatorComponent={ListSeparator}
          ListEmptyComponent={
            <EmptyState icon="time-outline" title="Історія з’явиться після відкриття тайтлів." />
          }
          renderSectionHeader={({ section }) => (
            <Text style={styles.day} accessibilityRole="header">
              {section.title}
            </Text>
          )}
          renderItem={({ item }) => (
            <TitleCard
              name={item.name}
              posterUrl={item.poster_url}
              subtitle={`${timeOf(item.opened_at)} · ${leftOffLabel(item)}`}
              badge={item.has_unread ? 'NEW' : null}
              onPress={() =>
                openWatch({ titleId: item.id, url: item.anitube_url, name: item.name })
              }
              onLongPress={() => openActions(item)}
            />
          )}
        />
      ) : (
        <SkeletonList />
      )}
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
  list: {
    paddingBottom: spacing.xl,
  },
  day: {
    color: colors.accent,
    fontWeight: '700',
    fontSize: 14,
    paddingVertical: spacing.sm,
    backgroundColor: colors.bg,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
