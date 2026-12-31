import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text } from 'react-native';
import { colors, spacing } from '../theme';

type Props = {
  label: string;
  /** The title is in one of the lists. */
  listed: boolean;
  disabled: boolean;
  onPress: () => void;
};

/** Under the app's player: the title's list, and the way to change it. */
export function ListButton({ label, listed, disabled, onPress }: Props) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, (disabled || pressed) && styles.dimmed]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
    >
      <Ionicons
        name={listed ? 'bookmark' : 'bookmark-outline'}
        size={18}
        color={colors.accent}
      />
      <Text style={styles.text} numberOfLines={1}>
        {label}
      </Text>
      <Ionicons name="chevron-down" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  dimmed: {
    opacity: 0.6,
  },
  text: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
});
