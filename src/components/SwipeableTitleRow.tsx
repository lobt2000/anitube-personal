import { cloneElement, isValidElement, useRef } from 'react';
import { StyleSheet, Text, type AccessibilityActionEvent, type PressableProps } from 'react-native';
import Swipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import type { TitleRow } from '../db/types';
import { canIncrement, canMarkSeen } from '../lib/swipe';
import { colors, spacing } from '../theme';

/**
 * Horizontal travel before the swipe takes over from vertical scroll and pull-to-refresh.
 * The library default (10) is easy to cross while scrolling diagonally.
 */
const DRAG_OFFSET = 24;

type Props = {
  title: TitleRow;
  /** A single element that forwards accessibility actions to its focusable view. */
  children: React.ReactNode;
  onIncrement(): void;
  onMarkSeen(): void;
};

function ActionPanel({
  label,
  progress,
  color,
}: {
  label: string;
  progress: SharedValue<number>;
  color: string;
}) {
  // Hidden at rest, so it never shows through the card's pressed opacity.
  const visibility = useAnimatedStyle(() => ({ opacity: progress.value > 0 ? 1 : 0 }));
  return (
    <Animated.View style={[styles.panel, { backgroundColor: color }, visibility]}>
      <Text style={styles.panelText}>{label}</Text>
    </Animated.View>
  );
}

/** Swipe right for «+1», swipe left to mark as seen. A full swipe acts; there are no buttons. */
export function SwipeableTitleRow({ title, children, onIncrement, onMarkSeen }: Props) {
  const ref = useRef<SwipeableMethods>(null);
  const increment = canIncrement(title);
  const markSeen = canMarkSeen(title);

  const actions = [
    ...(increment ? [{ name: 'increment', label: '+1 серія' }] : []),
    ...(markSeen ? [{ name: 'markSeen', label: 'Позначити переглянутим' }] : []),
  ];

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const { actionName } = event.nativeEvent;
    if (actionName === 'increment' && increment) onIncrement();
    if (actionName === 'markSeen' && markSeen) onMarkSeen();
  };

  // The direction is the way the finger moved: RIGHT has opened the left panel.
  const onOpen = (direction: SwipeDirection) => {
    ref.current?.close();
    if (direction === SwipeDirection.RIGHT) {
      if (increment) onIncrement();
    } else if (markSeen) {
      onMarkSeen();
    }
  };

  return (
    <Swipeable
      ref={ref}
      dragOffsetFromLeft={DRAG_OFFSET}
      dragOffsetFromRight={-DRAG_OFFSET}
      renderLeftActions={
        increment
          ? (progress) => <ActionPanel label="+1" progress={progress} color={colors.accent} />
          : undefined
      }
      renderRightActions={
        markSeen
          ? (progress) => (
              <ActionPanel label="Переглянуто" progress={progress} color={colors.accentSoft} />
            )
          : undefined
      }
      onSwipeableOpen={onOpen}
    >
      {isValidElement<PressableProps>(children)
        ? cloneElement(children, { accessibilityActions: actions, onAccessibilityAction })
        : children}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  panel: {
    minWidth: 120,
    paddingHorizontal: spacing.lg,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
});
