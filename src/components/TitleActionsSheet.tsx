import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LIST_DEFS, STATUS_LABELS } from '../anitube/lists';
import type { TitleRow, TitleStatus } from '../db/types';
import { canFinish } from '../lib/progress';
import { colors, spacing } from '../theme';
import { BottomSheet } from './BottomSheet';
import { Chip } from './Chip';
import { EpisodeStepper } from './EpisodeStepper';

const STATUSES = LIST_DEFS.map((d) => d.status);

type Props = {
  title: TitleRow | null;
  onClose: () => void;
  onSetStatus: (status: TitleStatus) => void;
  onToggleFavorite: () => void;
  onToggleMute: () => void;
  onSetEpisode: (episode: number) => void;
  /** Only where the sheet is opened from the history. */
  onRemoveFromHistory?: () => void;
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
  onToggleFavorite,
  onToggleMute,
  onSetEpisode,
  onRemoveFromHistory,
  onDelete,
}: Props) {
  return (
    <BottomSheet visible={title != null} title={title?.name ?? ''} onClose={onClose}>
      {title ? (
        <View style={styles.content}>
          <Text style={styles.section}>Прогрес</Text>
          <EpisodeStepper
            watched={title.watched_episode}
            released={title.episodes_current}
            total={title.episodes_total}
            onChange={onSetEpisode}
          />
          {canFinish(title) ? (
            <Pressable
              style={styles.finish}
              onPress={() => onSetStatus('completed')}
              accessibilityRole="button"
            >
              <Text style={styles.finishText}>
                Усі серії переглянуто. Перенести в «{STATUS_LABELS.completed}»
              </Text>
            </Pressable>
          ) : null}

          <Text style={styles.section}>Список</Text>
          <View style={styles.wrap}>
            {STATUSES.map((status) => (
              <Chip
                key={status}
                label={STATUS_LABELS[status]}
                active={title.status === status}
                onPress={() => onSetStatus(status)}
              />
            ))}
          </View>

          <Pressable style={styles.row} onPress={onToggleFavorite} accessibilityRole="button">
            <Text style={styles.rowText}>
              {title.is_favorite ? '★ В улюблених' : '☆ Не в улюблених'}
            </Text>
            <Text style={styles.rowHint}>{title.is_favorite ? 'Прибрати' : 'Додати'}</Text>
          </Pressable>

          <Pressable style={styles.row} onPress={onToggleMute} accessibilityRole="button">
            <Text style={styles.rowText}>
              {title.notify_muted ? '🔕 Сповіщення вимкнено' : '🔔 Сповіщення увімкнено'}
            </Text>
            <Text style={styles.rowHint}>{title.notify_muted ? 'Увімкнути' : 'Вимкнути'}</Text>
          </Pressable>

          {onRemoveFromHistory ? (
            <Pressable style={styles.row} onPress={onRemoveFromHistory} accessibilityRole="button">
              <Text style={styles.rowText}>Прибрати з історії</Text>
            </Pressable>
          ) : null}

          <Pressable style={styles.row} onPress={onDelete} accessibilityRole="button">
            <Text style={[styles.rowText, styles.danger]}>Видалити зі списків</Text>
          </Pressable>
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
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
  finish: {
    backgroundColor: colors.accentSoft,
    borderRadius: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  finishText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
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
