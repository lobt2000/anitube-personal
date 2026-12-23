import { Pressable, StyleSheet, Text, View } from 'react-native';
import { tapLight } from '../services/haptics';
import { colors, spacing } from '../theme';

type Props = {
  watched: number;
  released: number;
  total: number | null;
  onChange: (episode: number) => void;
  compact?: boolean;
};

/** "Серія 5 / 12 (вийшло 7)" with − / + and a jump-to-latest button. */
export function EpisodeStepper({ watched, released, total, onChange, compact }: Props) {
  const max = released > 0 ? released : Number.POSITIVE_INFINITY;
  const canInc = watched < max;
  const label =
    `${compact ? '' : 'Переглянуто '}${watched}` +
    (total ? ` / ${total}` : released ? ` / ${released}` : '') +
    (!compact && total && released && released < total ? ` · вийшло ${released}` : '');

  const step = (delta: number) => {
    tapLight();
    onChange(watched + delta);
  };

  return (
    <View style={styles.row}>
      <Pressable
        style={[styles.btn, watched <= 0 && styles.disabled]}
        disabled={watched <= 0}
        onPress={() => step(-1)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Мінус одна серія"
      >
        <Text style={styles.btnText}>−</Text>
      </Pressable>
      <Text style={[styles.label, compact && styles.labelCompact]} numberOfLines={1}>
        {label}
      </Text>
      <Pressable
        style={[styles.btn, !canInc && styles.disabled]}
        disabled={!canInc}
        onPress={() => step(1)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Плюс одна серія"
      >
        <Text style={styles.btnText}>+</Text>
      </Pressable>
      {!compact && released > 0 && watched < released ? (
        <Pressable
          style={styles.latest}
          onPress={() => onChange(released)}
          accessibilityRole="button"
        >
          <Text style={styles.latestText}>До {released}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  btn: {
    minWidth: 34,
    minHeight: 34,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.35,
  },
  label: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    minWidth: 60,
    textAlign: 'center',
  },
  labelCompact: {
    fontSize: 12,
    minWidth: 44,
  },
  latest: {
    marginLeft: 'auto',
    backgroundColor: colors.accentSoft,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  latestText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
});
