import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STATUS_LABELS } from '../anitube/lists';
import type { TitleRow, TitleStatus } from '../db/types';
import { colors, spacing } from '../theme';
import { EpisodeStepper } from './EpisodeStepper';

const STATUSES: TitleStatus[] = ['watching', 'planned', 'completed', 'on_hold', 'dropped'];

type Props = {
  title: TitleRow | null;
  onClose: () => void;
  onSetStatus: (status: TitleStatus) => void;
  onToggleMute: () => void;
  onSetEpisode: (episode: number) => void;
  onDelete: () => void;
};

/**
 * Bottom sheet for a tracked title. Replaces Alert.alert, which shows at most
 * three buttons on Android (status options and «Видалити» were unreachable).
 */
export function TitleActionsSheet({
  title,
  onClose,
  onSetStatus,
  onToggleMute,
  onSetEpisode,
  onDelete,
}: Props) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={title != null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Закрити"
      />
      {title ? (
        <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]}>
          <Text style={styles.name} numberOfLines={2}>
            {title.name}
          </Text>
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.section}>Прогрес</Text>
            <EpisodeStepper
              watched={title.watched_episode}
              released={title.episodes_current}
              total={title.episodes_total}
              onChange={onSetEpisode}
            />

            <Text style={styles.section}>Список</Text>
            <View style={styles.wrap}>
              {STATUSES.map((status) => {
                const active = title.status === status;
                return (
                  <Pressable
                    key={status}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => onSetStatus(status)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {STATUS_LABELS[status]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable style={styles.row} onPress={onToggleMute} accessibilityRole="button">
              <Text style={styles.rowText}>
                {title.notify_muted ? '🔕 Сповіщення вимкнено' : '🔔 Сповіщення увімкнено'}
              </Text>
              <Text style={styles.rowHint}>{title.notify_muted ? 'Увімкнути' : 'Вимкнути'}</Text>
            </Pressable>

            <Pressable style={styles.row} onPress={onDelete} accessibilityRole="button">
              <Text style={[styles.rowText, styles.danger]}>Видалити зі списків</Text>
            </Pressable>
          </ScrollView>
        </View>
      ) : null}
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
  name: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.sm,
  },
  content: {
    gap: spacing.sm,
  },
  section: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    marginTop: spacing.sm,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.text,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: spacing.sm,
  },
  rowText: {
    color: colors.text,
    fontSize: 15,
  },
  rowHint: {
    color: colors.accent,
    fontWeight: '600',
  },
  danger: {
    color: colors.danger,
  },
});
