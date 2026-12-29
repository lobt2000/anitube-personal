import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '../theme';
import { Button } from './Button';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

type Props = {
  icon: IoniconName;
  title: string;
  /** The first action is the main one (brighter). */
  actions?: { label: string; onPress(): void }[];
};

export function EmptyState({ icon, title, actions }: Props) {
  return (
    <View style={styles.container}>
      <Ionicons name={icon} size={48} color={colors.textMuted} />
      <Text style={styles.title}>{title}</Text>
      {actions?.map((action, index) => (
        <Button
          key={action.label}
          label={action.label}
          kind={index === 0 ? 'primary' : 'secondary'}
          size="large"
          onPress={action.onPress}
          style={styles.button}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  title: {
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 22,
  },
  button: {
    alignSelf: 'stretch',
  },
});
