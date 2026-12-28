import { cloneElement, isValidElement, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
  type PressableProps,
} from 'react-native';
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

/** Share of the row width the finger has to travel for the swipe to act. */
const SWIPE_THRESHOLD = 0.4;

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
  side,
}: {
  label: string;
  progress: SharedValue<number>;
  color: string;
  side: 'left' | 'right';
}) {
  // Hidden at rest, so it never shows through the card's pressed opacity.
  const visibility = useAnimatedStyle(() => ({ opacity: progress.value > 0 ? 1 : 0 }));
  return (
    <Animated.View
      style={[
        styles.panel,
        side === 'left' ? styles.panelLeft : styles.panelRight,
        { backgroundColor: color },
        visibility,
      ]}
    >
      <Text style={styles.panelText}>{label}</Text>
    </Animated.View>
  );
}

/** Last measured row width: rows mounted later start with it (one render instead of two). */
let lastRowWidth = 0;

/** Swipe right for «+1», swipe left to clear NEW (progress stays). A full swipe acts; there are no buttons. */
export function SwipeableTitleRow({ title, children, onIncrement, onMarkSeen }: Props) {
  const ref = useRef<SwipeableMethods>(null);
  const increment = canIncrement(title);
  const markSeen = canMarkSeen(title);
  const windowWidth = useWindowDimensions().width;
  const [rowWidth, setRowWidth] = useState(lastRowWidth);
  const threshold = (rowWidth || windowWidth) * SWIPE_THRESHOLD;

  const actions = [
    ...(increment ? [{ name: 'plusOne', label: '+1 серія' }] : []),
    ...(markSeen ? [{ name: 'markSeen', label: 'Прибрати позначку NEW' }] : []),
  ];

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const { actionName } = event.nativeEvent;
    if (actionName === 'plusOne' && increment) onIncrement();
    if (actionName === 'markSeen' && markSeen) onMarkSeen();
  };

  // The direction is the way the finger moved: RIGHT has opened the left panel.
  // Acting on «will open» (the release) avoids waiting for the row to settle at full width.
  const onWillOpen = (direction: SwipeDirection) => {
    ref.current?.close();
    if (direction === SwipeDirection.RIGHT) {
      if (increment) onIncrement();
    } else if (markSeen) {
      onMarkSeen();
    }
  };

  return (
    <View
      onLayout={(event) => {
        lastRowWidth = event.nativeEvent.layout.width;
        setRowWidth(lastRowWidth);
      }}
    >
      <Swipeable
        ref={ref}
        dragOffsetFromLeft={DRAG_OFFSET}
        dragOffsetFromRight={-DRAG_OFFSET}
        leftThreshold={threshold}
        rightThreshold={threshold}
        renderLeftActions={
          increment
            ? (progress) => (
                <ActionPanel label="+1" progress={progress} color={colors.accent} side="left" />
              )
            : undefined
        }
        renderRightActions={
          markSeen
            ? (progress) => (
                <ActionPanel
                  label="Прибрати NEW"
                  progress={progress}
                  color={colors.accentSoft}
                  side="right"
                />
              )
            : undefined
        }
        onSwipeableWillOpen={onWillOpen}
      >
        {isValidElement<PressableProps>(children)
          ? cloneElement(children, { accessibilityActions: actions, onAccessibilityAction })
          : children}
      </Swipeable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Stretches over the whole row, so the row follows the finger all the way.
  panel: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    borderRadius: 14,
    justifyContent: 'center',
  },
  panelLeft: {
    alignItems: 'flex-start',
  },
  panelRight: {
    alignItems: 'flex-end',
  },
  panelText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
});
