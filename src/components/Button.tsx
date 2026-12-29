import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  /** One main button per screen or group is `primary`. */
  kind?: 'primary' | 'secondary';
  size?: 'small' | 'medium' | 'large';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function Button({
  label,
  onPress,
  kind = 'primary',
  size = 'medium',
  disabled = false,
  style,
}: Props) {
  return (
    <Pressable
      style={[
        styles.button,
        kind === 'secondary' && styles.secondary,
        size === 'large' && styles.large,
        disabled && styles.disabled,
        style,
      ]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
    >
      <Text style={[styles.text, { fontSize: FONT_SIZE[size] }]}>{label}</Text>
    </Pressable>
  );
}

const FONT_SIZE = { small: 13, medium: 14, large: 15 };

const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondary: {
    backgroundColor: colors.accentSoft,
  },
  large: {
    paddingVertical: 14,
  },
  disabled: {
    opacity: 0.5,
  },
  text: {
    color: colors.text,
    fontWeight: '700',
    textAlign: 'center',
  },
});
