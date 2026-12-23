import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { TitleCard } from '../components/TitleCard';
import { listHistory, type HistoryListItem } from '../db/database';
import { openWatch } from '../navigation/watch';
import { colors, spacing } from '../theme';

const Separator = () => <View style={{ height: spacing.sm }} />;

export function HistoryScreen() {
  const [items, setItems] = useState<HistoryListItem[]>([]);

  // Reload on focus: the title just opened in the player moves to the top.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void listHistory().then((rows) => {
        if (!cancelled) setItems(rows);
      });
      return () => {
        cancelled = true;
      };
    }, []),
  );

  return (
    <View style={styles.container}>
      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={items.length ? undefined : styles.emptyContainer}
        ItemSeparatorComponent={Separator}
        ListEmptyComponent={
          <Text style={styles.empty}>Історія з’явиться після відкриття тайтлів.</Text>
        }
        renderItem={({ item }) => (
          <TitleCard
            name={item.name}
            posterUrl={item.poster_url}
            subtitle={`${item.event === 'opened' ? 'Відкрито' : 'Переглянуто'} · ${new Date(item.at).toLocaleString('uk-UA')}`}
            onPress={() =>
              openWatch({
                titleId: item.title_id,
                url: item.anitube_url,
                name: item.name,
              })
            }
          />
        )}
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
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  empty: {
    color: colors.textMuted,
    textAlign: 'center',
  },
});