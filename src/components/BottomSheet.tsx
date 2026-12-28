import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing } from '../theme';

type Props = {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** Scrolls when it does not fit. */
  children: ReactNode;
  /** Stays below the scrolling part. */
  footer?: ReactNode;
};

/** Modal sheet from the bottom edge; a tap outside or Back closes it. */
export function BottomSheet({ visible, title, onClose, children, footer }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Закрити"
      />
      <View
        style={[
          styles.sheet,
          {
            paddingBottom: spacing.lg + insets.bottom,
            // The navigation bar is at the side in landscape.
            paddingLeft: spacing.lg + insets.left,
            paddingRight: spacing.lg + insets.right,
          },
        ]}
      >
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        <ScrollView style={styles.scroll}>{children}</ScrollView>
        {footer}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: spacing.lg,
    maxHeight: '75%',
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  title: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.sm,
  },
  scroll: {
    flexGrow: 0,
  },
});
