import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Track, TrackPosition } from '../anitube/playerControls';
import { tabRows, tabTarget } from '../lib/tracks';
import { colors, spacing } from '../theme';
import { BottomSheet } from './BottomSheet';
import { Chip } from './Chip';

type PickerProps = {
  tracks: Track[];
  active: TrackPosition;
  onSelect: (position: TrackPosition) => void;
  /** An episode was tapped, the current one included. */
  onDone?: () => void;
};

type Props = PickerProps & {
  visible: boolean;
  onClose: () => void;
};

/**
 * The page's dubs, players and episodes, big enough for a finger. Memoized: there can be
 * hundreds of episodes, and the player reports its time every few seconds.
 */
export const EpisodePicker = memo(function EpisodePicker({
  tracks,
  active,
  onSelect,
  onDone,
}: PickerProps) {
  const track = tracks.find((t) => t.id === active.id);
  return (
    <>
      {tabRows(tracks, active.id)
        // A single tab is no choice.
        .filter((tabs) => tabs.length > 1)
        .map((tabs) => (
          <View key={tabs[0].id} style={styles.tabs}>
            {tabs.map((tab) => (
              <Chip
                key={tab.id}
                label={tab.label}
                active={tab.selected}
                onPress={() => {
                  const target = tab.selected ? null : tabTarget(tracks, active, tab.id);
                  if (target) onSelect(target);
                }}
              />
            ))}
          </View>
        ))}
      <View style={styles.episodes}>
        {track?.episodes.map((episode, index) => {
          const current = index === active.index;
          return (
            <Pressable
              key={index}
              style={[
                styles.episode,
                episode.watched && styles.watched,
                current && styles.current,
              ]}
              onPress={() => {
                if (!current) onSelect({ id: track.id, index });
                onDone?.();
              }}
              accessibilityRole="button"
              accessibilityLabel={`${episode.label}${episode.watched ? ', переглянуто' : ''}`}
              accessibilityState={{ selected: current }}
            >
              <Text
                style={[
                  styles.episodeText,
                  episode.watched && styles.watchedText,
                  current && styles.currentText,
                ]}
                numberOfLines={1}
              >
                {episode.n || episode.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
});

export function EpisodesSheet({ visible, onClose, ...picker }: Props) {
  return (
    <BottomSheet visible={visible} title="Серії та озвучка" onClose={onClose}>
      <EpisodePicker {...picker} onDone={onClose} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  episodes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  episode: {
    minWidth: 48,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  watched: {
    backgroundColor: colors.bg,
  },
  current: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  episodeText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  watchedText: {
    color: colors.textMuted,
  },
  currentText: {
    color: colors.text,
  },
});
