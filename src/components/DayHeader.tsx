import { StyleSheet, Text } from 'react-native';
import { colors, spacing } from '../theme';

/** Sticky header of one day in a list. */
export function DayHeader({ title }: { title: string }) {
  return (
    <Text style={styles.day} accessibilityRole="header">
      {title}
    </Text>
  );
}

const styles = StyleSheet.create({
  day: {
    color: colors.accent,
    fontWeight: '700',
    fontSize: 14,
    paddingVertical: spacing.sm,
    // Rows scroll under it.
    backgroundColor: colors.bg,
  },
});
