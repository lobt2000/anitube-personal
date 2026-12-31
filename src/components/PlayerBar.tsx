import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { OPENING_SECONDS, speedLabel } from '../lib/playerOptions';
import { tapLight } from '../services/haptics';
import { colors, spacing } from '../theme';

type Props = {
  /** The episode itself is running (not loading, not an ad): seeking works. */
  canSeek: boolean;
  speed: number;
  sleepOn: boolean;
  expanded: boolean;
  onSeek: (seconds: number) => void;
  onSpeed: () => void;
  onSleep: () => void;
  /** Absent when the episodes are on the screen already. */
  onEpisodes?: () => void;
  onExpand: () => void;
};

type ButtonProps = {
  label: string;
  onPress: () => void;
  text?: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  /** ±10 s: Ionicons has no such icons. */
  seekIcon?: 'replay-10' | 'forward-10';
  active?: boolean;
  disabled?: boolean;
};

function BarButton({ label, onPress, text, icon, seekIcon, active, disabled }: ButtonProps) {
  const color = active ? colors.accent : colors.text;
  return (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
      disabled={disabled}
      onPress={() => {
        tapLight();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
    >
      {icon ? (
        <Ionicons name={icon} size={20} color={color} />
      ) : seekIcon ? (
        <MaterialIcons name={seekIcon} size={26} color={color} />
      ) : (
        <Text style={[styles.text, { color }]} numberOfLines={1}>
          {text}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * The app's own controls for the video in the page. Over the full-screen video only the
 * ones used while watching: seeking, speed and the way out.
 */
export function PlayerBar({
  canSeek,
  speed,
  sleepOn,
  expanded,
  onSeek,
  onSpeed,
  onSleep,
  onEpisodes,
  onExpand,
}: Props) {
  return (
    <View style={styles.bar}>
      <BarButton
        text="−10"
        seekIcon={expanded ? 'replay-10' : undefined}
        label="Назад на 10 секунд"
        disabled={!canSeek}
        onPress={() => onSeek(-10)}
      />
      <BarButton
        text="+10"
        seekIcon={expanded ? 'forward-10' : undefined}
        label="Вперед на 10 секунд"
        disabled={!canSeek}
        onPress={() => onSeek(10)}
      />
      {expanded ? null : (
        <BarButton
          text={`+${OPENING_SECONDS}`}
          label="Пропустити опенінг"
          disabled={!canSeek}
          onPress={() => onSeek(OPENING_SECONDS)}
        />
      )}
      <BarButton
        text={speedLabel(speed)}
        label="Швидкість"
        active={speed !== 1}
        onPress={onSpeed}
      />
      {expanded ? null : (
        <BarButton
          icon={sleepOn ? 'moon' : 'moon-outline'}
          label="Таймер сну"
          active={sleepOn}
          onPress={onSleep}
        />
      )}
      {onEpisodes && !expanded ? (
        <BarButton icon="list" label="Серії та озвучка" onPress={onEpisodes} />
      ) : null}
      <BarButton
        icon={expanded ? 'contract' : 'expand'}
        label={expanded ? 'Вийти з повного екрана' : 'На весь екран'}
        onPress={onExpand}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
  },
  button: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontSize: 14,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.35,
  },
  pressed: {
    opacity: 0.6,
  },
});
