import { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { CARD_TEXT_INSET, CardButton } from '../components/CardButton';
import { EmptyState } from '../components/EmptyState';
import { ListSeparator } from '../components/ListSeparator';
import { listContent, screenStyles } from '../components/screenStyles';
import { SkeletonList } from '../components/SkeletonCard';
import { TitleCard } from '../components/TitleCard';
import {
  listHiddenRecommendations,
  unhideRecommendation,
  type HiddenRecommendation,
} from '../db/hiddenRecommendations';
import { openWatch } from '../navigation/watch';
import { spacing } from '../theme';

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
    <View style={screenStyles.container}>
      {items ? (
        <FlatList
          data={items}
          keyExtractor={(item) => item.url}
          contentContainerStyle={listContent(items)}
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
              <CardButton
                label="Повернути"
                accessibilityLabel={`Повернути «${item.name}» у рекомендації`}
                onPress={() => void restore(item.url).catch(() => undefined)}
                style={styles.restore}
              />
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
  cardBlock: {
    gap: spacing.xs,
  },
  restore: {
    alignSelf: 'flex-start',
    marginLeft: CARD_TEXT_INSET,
  },
});
