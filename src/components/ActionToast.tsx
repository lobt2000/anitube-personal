import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import type { Toast } from '../hooks/useToast';
import { colors, spacing } from '../theme';

type Props = {
  /** null hides the toast. */
  toast: Toast | null;
  onHide(key: string): void;
};

/**
 * Bottom toast with one action («Скасувати»). It is positioned inside the screen,
 * which ends above the tab bar, so the bottom safe-area inset is already covered.
 */
export function ActionToast({ toast, onHide }: Props) {
  if (!toast) return null;
  return (
    <Animated.View
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(150)}
      style={styles.toast}
      accessibilityLiveRegion="polite"
    >
      <Text style={styles.message} numberOfLines={2}>
        {toast.message}
      </Text>
      <Pressable
        onPress={() => {
          onHide(toast.key);
          toast.onAction();
        }}
        accessibilityRole="button"
        hitSlop={12}
      >
        <Text style={styles.action}>{toast.actionLabel}</Text>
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
  action: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
});
