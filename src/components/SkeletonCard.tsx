import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { colors, spacing } from '../theme';

/** Half of the 0.4↔1 pulse cycle. */
const PULSE_MS = 700;

/** Placeholder with the footprint of TitleCard, so the list doesn't jump when data arrives. */
export function SkeletonCard() {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(reducedMotion ? 1 : 0.4);

  useEffect(() => {
    if (reducedMotion) return;
    opacity.set(withRepeat(withTiming(1, { duration: PULSE_MS }), -1, true));
    return () => cancelAnimation(opacity);
  }, [opacity, reducedMotion]);

  const pulse = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return (
    <View style={styles.card}>
      <Animated.View style={[styles.poster, pulse]} />
      <Animated.View style={[styles.meta, pulse]}>
        <View style={[styles.bar, styles.barName]} />
        <View style={[styles.bar, styles.barSubtitle]} />
      </Animated.View>
    </View>
  );
}

/** Announced to screen readers as one «loading» element; the empty blocks are hidden. */
export function SkeletonList({ count = 6 }: { count?: number }) {
  return (
    <View style={styles.container} accessible accessibilityLabel="Завантаження…">
      <View
        style={styles.list}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {Array.from({ length: count }, (_, index) => (
          <SkeletonCard key={index} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignSelf: 'stretch',
    overflow: 'hidden',
  },
  list: {
    gap: spacing.sm,
  },
  card: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  poster: {
    width: 64,
    height: 90,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
  },
  meta: {
    flex: 1,
    gap: spacing.sm,
  },
  bar: {
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.surfaceAlt,
  },
  barName: {
    width: '75%',
  },
  barSubtitle: {
    width: '50%',
  },
});
