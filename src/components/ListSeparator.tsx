import { StyleSheet, View } from 'react-native';
import { spacing } from '../theme';

/** Gap between list rows, for FlatList's ItemSeparatorComponent. */
export function ListSeparator() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  gap: { height: spacing.sm },
});
