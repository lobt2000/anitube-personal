import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { colors, spacing } from '../theme';

/** Puts buttons under a TitleCard's text: past its poster. */
export const CARD_TEXT_INSET = 64 + spacing.md;

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Three in a row have to fit on a narrow screen. */
  compact?: boolean;
  danger?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

/** A small button under a card in a list. */
export function CardButton({
  label,
  onPress,
  disabled = false,
  compact = false,
  danger = false,
  accessibilityLabel,
  style,
}: Props) {
  return (
    <Pressable
      style={[
        styles.button,
        compact && styles.compact,
        danger && styles.danger,
        disabled && styles.disabled,
        style,
      ]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Text style={[styles.text, compact && styles.compactText, danger && styles.dangerText]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  compact: {
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  danger: {
    borderColor: colors.danger,
  },
  disabled: {
    opacity: 0.5,
  },
  text: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  compactText: {
    fontSize: 12,
  },
  dangerText: {
    color: colors.danger,
  },
});
