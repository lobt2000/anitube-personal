import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../theme';

type Props = {
  name: string;
  onBack: () => void;
  /** Between the name and the switch. */
  children?: ReactNode;
  /** Whether the app's own player is open rather than AniTube's page. */
  onApp: boolean;
  /** Undefined while neither is open yet. */
  onSwitch: (() => void) | undefined;
  hidden: boolean;
};

export function PlayerTopBar({ name, onBack, children, onApp, onSwitch, hidden }: Props) {
  return (
    <View style={[styles.topBar, hidden && styles.hidden]}>
      <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button">
        <Text style={styles.back}>← Назад</Text>
      </Pressable>
      <Text style={styles.title} numberOfLines={1}>
        {name}
      </Text>
      {children}
      <Pressable
        onPress={onSwitch}
        disabled={!onSwitch}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={onApp ? 'Відкрити сторінку AniTube' : 'Плеєр без сторінки сайту'}
      >
        <Ionicons
          name={onApp ? 'globe-outline' : 'phone-portrait-outline'}
          size={20}
          color={onSwitch ? colors.accent : colors.textMuted}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  hidden: {
    display: 'none',
  },
  back: {
    color: colors.accent,
    fontWeight: '700',
  },
  title: {
    flex: 1,
    color: colors.text,
    fontWeight: '600',
  },
});
