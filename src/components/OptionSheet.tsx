import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text } from 'react-native';
import { colors } from '../theme';
import { BottomSheet } from './BottomSheet';

type Props<T> = {
  visible: boolean;
  title: string;
  options: readonly { value: T; label: string }[];
  /** Null when none is picked yet. */
  value: T | null;
  onSelect: (value: T) => void;
  onClose: () => void;
};

/** Bottom sheet for picking one option from a list. */
export function OptionSheet<T extends string | number>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
}: Props<T>) {
  return (
    <BottomSheet visible={visible} title={title} onClose={onClose}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            style={styles.row}
            onPress={() => onSelect(option.value)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
          >
            <Text style={[styles.rowText, selected && styles.rowTextSelected]}>{option.label}</Text>
            {selected ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
          </Pressable>
        );
      })}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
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
