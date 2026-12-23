import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View, type PressableProps } from 'react-native';
import { colors, spacing } from '../theme';

type Props = {
  name: string;
  posterUrl?: string | null;
  subtitle?: string;
  badge?: string | null;
  onPress?: () => void;
  onLongPress?: () => void;
} & Pick<PressableProps, 'accessibilityActions' | 'onAccessibilityAction'>;

export function TitleCard({
  name,
  posterUrl,
  subtitle,
  badge,
  onPress,
  onLongPress,
  accessibilityActions,
  onAccessibilityAction,
}: Props) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      {posterUrl ? (
        <Image source={{ uri: posterUrl }} style={styles.poster} contentFit="cover" />
      ) : (
        <View style={[styles.poster, styles.posterFallback]} />
      )}
      <View style={styles.meta}>
        <Text style={styles.name} numberOfLines={2}>
          {name}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {badge ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
  pressed: {
    opacity: 0.85,
  },
  poster: {
    width: 64,
    height: 90,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
  },
  posterFallback: {
    borderWidth: 1,
    borderColor: colors.border,
  },
  meta: {
    flex: 1,
    gap: 4,
  },
  name: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 13,
  },
  badge: {
    backgroundColor: colors.badge,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeText: {
    color: '#1a1408',
    fontSize: 12,
    fontWeight: '700',
  },
});