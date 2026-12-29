import { StyleSheet } from 'react-native';
import { colors, spacing } from '../theme';

/** What every screen with a list has in common. */
export const screenStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  list: {
    paddingBottom: spacing.xl,
  },
  /** The «nothing here» text in the middle of the screen. */
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 22,
  },
});

/** `contentContainerStyle` of a list. */
export const listContent = (rows: readonly unknown[]) =>
  rows.length ? screenStyles.list : screenStyles.emptyList;
