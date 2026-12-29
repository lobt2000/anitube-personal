import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text } from 'react-native';
import { tapLight } from '../services/haptics';
import { colors, spacing } from '../theme';

type Props = {
  /** As the site names it: «5 серія». */
  label: string;
  onPress: () => void;
};

/** Over the full-screen video near its end, above the player's own buttons. */
export function NextEpisodeButton({ label, onPress }: Props) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      onPress={() => {
        tapLight();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`Наступна серія: ${label}`}
    >
      <Ionicons name="play-skip-forward" size={18} color={colors.bg} />
      <Text style={styles.text} numberOfLines={1}>
        Наступна серія
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    right: spacing.xl,
    bottom: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: 8,
    backgroundColor: 'rgba(242,245,248,0.92)',
  },
  pressed: {
    opacity: 0.7,
  },
  text: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '700',
  },
});
