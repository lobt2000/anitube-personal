import { Pressable, StyleSheet, Text, type PressableProps } from 'react-native';
import { colors } from '../theme';

type Props = {
  label: string;
  active: boolean;
  onPress: () => void;
} & Pick<PressableProps, 'onLayout'>;

/** Pill for picking one of several options (filters, lists). */
export function Chip({ label, active, onPress, onLayout }: Props) {
  return (
    <Pressable
      onPress={onPress}
      onLayout={onLayout}
      style={[styles.chip, active && styles.chipActive]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.text, active && styles.textActive]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  text: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
  },
  textActive: {
    color: colors.text,
  },
});
