import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../theme';
import { BottomSheet } from './BottomSheet';
import { Chip } from './Chip';

export type RecFilters = { ongoingOnly: boolean; genre: string | null; type: string | null };

export const NO_REC_FILTERS: RecFilters = { ongoingOnly: false, genre: null, type: null };

export function countRecFilters(f: RecFilters): number {
  return Number(f.ongoingOnly) + Number(f.genre != null) + Number(f.type != null);
}

type Props = {
  visible: boolean;
  value: RecFilters;
  genres: string[];
  types: string[];
  /** How many recommendations match right now. */
  matches: number;
  onChange: (filters: RecFilters) => void;
  onClose: () => void;
};

/** «Для вас» filters. They apply at once, so the button only closes the sheet. */
export function RecFilterSheet({
  visible,
  value,
  genres,
  types,
  matches,
  onChange,
  onClose,
}: Props) {
  /** A second tap on the picked option clears it. */
  const toggle = (key: 'genre' | 'type', option: string) =>
    onChange({ ...value, [key]: value[key] === option ? null : option });

  return (
    <BottomSheet
      visible={visible}
      title="Фільтри"
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Pressable
            style={[styles.button, countRecFilters(value) === 0 && styles.disabled]}
            disabled={countRecFilters(value) === 0}
            onPress={() => onChange(NO_REC_FILTERS)}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Скинути</Text>
          </Pressable>
          <Pressable
            style={[styles.button, styles.primary]}
            onPress={onClose}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Показати: {matches}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={styles.section}>Стан</Text>
      <View style={styles.wrap}>
        <Chip
          label="Лише онґоїнґи"
          active={value.ongoingOnly}
          onPress={() => onChange({ ...value, ongoingOnly: !value.ongoingOnly })}
        />
      </View>
      {genres.length ? (
        <>
          <Text style={styles.section}>Жанр</Text>
          <View style={styles.wrap}>
            {genres.map((g) => (
              <Chip key={g} label={g} active={value.genre === g} onPress={() => toggle('genre', g)} />
            ))}
          </View>
        </>
      ) : null}
      {types.length ? (
        <>
          <Text style={styles.section}>Тип</Text>
          <View style={styles.wrap}>
            {types.map((t) => (
              <Chip key={t} label={t} active={value.type === t} onPress={() => toggle('type', t)} />
            ))}
          </View>
        </>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  section: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  footer: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    paddingVertical: 12,
  },
  primary: {
    backgroundColor: colors.accent,
  },
  disabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: colors.text,
    fontWeight: '700',
  },
});
