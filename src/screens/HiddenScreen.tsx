import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState } from '../components/EmptyState';
import { ListSeparator } from '../components/ListSeparator';
import { SkeletonList } from '../components/SkeletonCard';
import { TitleCard } from '../components/TitleCard';
import {
  listHiddenRecommendations,
  unhideRecommendation,
  type HiddenRecommendation,
} from '../db/database';
import { openWatch } from '../navigation/watch';
import { colors, spacing } from '../theme';

/** Titles hidden from «Для вас», with a way back. «Для вас» rebuilds when it regains focus. */
export function HiddenScreen() {
  const [items, setItems] = useState<HiddenRecommendation[] | null>(null);

  const load = useCallback(async () => {
    setItems(await listHiddenRecommendations().catch(() => []));
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const restore = async (url: string) => {
    await unhideRecommendation(url);
    await load();
  };

  return (
    <View style={styles.container}>
      {items ? (
        <FlatList
          data={items}
          keyExtractor={(item) => item.url}
          contentContainerStyle={items.length ? styles.list : styles.emptyContainer}
          ItemSeparatorComponent={ListSeparator}
          ListEmptyComponent={
            <EmptyState icon="eye-outline" title="Ви нічого не приховали з «Для вас»." />
          }
          renderItem={({ item }) => (
            <View style={styles.cardBlock}>
              <TitleCard
                name={item.name}
                posterUrl={item.poster_url}
                subtitle={`Приховано ${new Date(item.hidden_at).toLocaleDateString('uk-UA')}`}
                onPress={() => openWatch({ titleId: null, url: item.url, name: item.name })}
              />
              <Pressable
                style={styles.restore}
                onPress={() => void restore(item.url).catch(() => undefined)}
                accessibilityRole="button"
                accessibilityLabel={`Повернути «${item.name}» у рекомендації`}
              >
                <Text style={styles.restoreText}>Повернути</Text>
              </Pressable>
            </View>
          )}
        />
      ) : (
        <SkeletonList />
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
  list: {
    paddingBottom: spacing.xl,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  cardBlock: {
    gap: spacing.xs,
  },
  restore: {
    alignSelf: 'flex-start',
    marginLeft: 64 + spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  restoreText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
});
