import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../theme';

/** Over the page while it loads. */
export function PlayerLoading() {
  return (
    <View style={styles.overlay}>
      <ActivityIndicator color={colors.accent} size="large" />
    </View>
  );
}

type ProblemProps = {
  title: string;
  detail?: string;
  action: { label: string; onPress: () => void };
};

/** In place of a page that did not open or a player that does not answer. */
export function PlayerProblem({ title, detail, action }: ProblemProps) {
  return (
    <View style={[styles.overlay, styles.problem]}>
      <Text style={styles.title}>{title}</Text>
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      <Pressable
        onPress={action.onPress}
        style={styles.button}
        accessibilityRole="button"
        hitSlop={8}
      >
        <Text style={styles.buttonText}>{action.label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15,20,25,0.35)',
  },
  problem: {
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  detail: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  button: {
    marginTop: spacing.sm,
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  buttonText: {
    color: colors.text,
    fontWeight: '700',
  },
});
