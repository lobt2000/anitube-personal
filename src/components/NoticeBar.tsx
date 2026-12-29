import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../theme';

type Action = { label: string; onPress: () => void };

type Props = {
  text: string;
  /** What the bar suggests. */
  action?: Action;
  /** Closes the bar. */
  dismiss: Action;
};

/** One line above the video with something to say. */
export function NoticeBar({ text, action, dismiss }: Props) {
  return (
    <View style={styles.bar}>
      <Text style={styles.text}>{text}</Text>
      {action ? (
        <Pressable onPress={action.onPress} hitSlop={8} accessibilityRole="button">
          <Text style={styles.action}>{action.label}</Text>
        </Pressable>
      ) : null}
      <Pressable onPress={dismiss.onPress} hitSlop={8} accessibilityRole="button">
        <Text style={styles.dismiss}>{dismiss.label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    backgroundColor: colors.surfaceAlt,
  },
  text: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
  },
  action: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  dismiss: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
});
