import Ionicons from '@expo/vector-icons/Ionicons';
import { Modal, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LIST_SORT_LABELS, type ListSort } from '../lib/listSort';
import { colors, spacing } from '../theme';

const SORTS = Object.keys(LIST_SORT_LABELS) as ListSort[];

type Props = {
  visible: boolean;
  value: ListSort;
  onSelect: (sort: ListSort) => void;
  onClose: () => void;
};

/** Bottom sheet with the list sort options, styled like TitleActionsSheet. */
export function SortSheet({ visible, value, onSelect, onClose }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Закрити"
      />
      <ScrollView
        style={styles.sheet}
        contentContainerStyle={[styles.content, { paddingBottom: spacing.lg + insets.bottom }]}
      >
        <Text style={styles.heading}>Сортування</Text>
        {SORTS.map((sort) => {
          const selected = sort === value;
          return (
            <Pressable
              key={sort}
              style={styles.row}
              onPress={() => onSelect(sort)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
            >
              <Text style={[styles.rowText, selected && styles.rowTextSelected]}>
                {LIST_SORT_LABELS[sort]}
              </Text>
              {selected ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    flexGrow: 0,
    maxHeight: '75%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  content: {
    padding: spacing.lg,
  },
  heading: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  rowText: {
    color: colors.text,
    fontSize: 15,
  },
  rowTextSelected: {
    color: colors.accent,
    fontWeight: '600',
  },
});
