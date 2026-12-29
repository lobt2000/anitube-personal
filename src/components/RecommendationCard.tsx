import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { RecommendationActions } from '../hooks/useRecommendations';
import { openWatch } from '../navigation/watch';
import type { Recommendation } from '../services/recommendationStore';
import { spacing } from '../theme';
import { CARD_TEXT_INSET, CardButton } from './CardButton';
import { TitleCard } from './TitleCard';

type Props = { item: Recommendation; busy: boolean; actions: RecommendationActions };

export const RecommendationCard = memo(function RecommendationCard({
  item,
  busy,
  actions,
}: Props) {
  return (
    <View style={styles.block}>
      <TitleCard
        name={item.name}
        posterUrl={item.posterUrl}
        subtitle={busy ? 'Зачекайте…' : item.reason}
        badge={item.hasUkrainianDub ? 'UA' : null}
        // A look at the page; only the buttons add to a list.
        onPress={() => openWatch({ titleId: null, url: item.url, name: item.name })}
      />
      <View style={styles.actions}>
        <CardButton
          compact
          label="Дивлюсь"
          disabled={busy}
          onPress={() => void actions.watch(item)}
        />
        <CardButton
          compact
          label="В план"
          disabled={busy}
          onPress={() => void actions.plan(item)}
        />
        <CardButton
          compact
          danger
          label="Приховати"
          disabled={busy}
          onPress={() => void actions.hide(item)}
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  block: {
    gap: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingLeft: CARD_TEXT_INSET,
  },
});
