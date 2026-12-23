import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { colors, spacing } from '../theme';

type Props = {
  /** null hides the toast. */
  message: string | null;
  onUndo(): void;
};

/**
 * Bottom toast with «Скасувати». It is positioned inside the screen, which ends
 * above the tab bar, so the tab bar already covers the bottom safe-area inset.
 */
export function UndoToast({ message, onUndo }: Props) {
  if (message == null) return null;
  return (
    <Animated.View
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(150)}
      style={styles.toast}
      accessibilityLiveRegion="polite"
    >
      <Text style={styles.message} numberOfLines={2}>
        {message}
      </Text>
      <Pressable onPress={onUndo} accessibilityRole="button" hitSlop={12}>
        <Text style={styles.undo}>Скасувати</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    elevation: 6,
  },
  message: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
  },
  undo: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
});
