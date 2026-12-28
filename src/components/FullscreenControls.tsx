import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing } from '../theme';

const HIDE_AFTER_MS = 4000;

/**
 * The player bar over the full-screen video. It folds into a small handle, so the
 * player's own buttons and the picture stay free; touches elsewhere go to the player.
 */
export function FullscreenControls({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(true);
  /** Bumped by every touch on the bar: it stays while it is used. */
  const [touches, setTouches] = useState(0);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setOpen(false), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [open, touches]);

  return (
    <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top }]}>
      {open ? (
        <View style={styles.bar} onTouchEnd={() => setTouches((n) => n + 1)}>
          {children}
        </View>
      ) : (
        <Pressable
          style={styles.handle}
          onPress={() => setOpen(true)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Показати кнопки"
        >
          <Ionicons name="chevron-down" size={18} color={colors.text} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: 560,
    backgroundColor: 'rgba(15,20,25,0.8)',
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  handle: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 3,
    backgroundColor: 'rgba(15,20,25,0.5)',
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
  },
});
