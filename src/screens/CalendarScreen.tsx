import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { groupCalendar, type CalendarItem } from '../anihub/calendar';
import { loadAiringCalendar } from '../anihub/schedule';
import { listTitles } from '../db/database';
import { openWatch } from '../navigation/watch';
import { colors, spacing } from '../theme';

function timeOf(ms: number): string {
  return new Date(ms).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
}

/** Airing schedule (AniHub, next ~14 days, UA-dubbed titles), grouped by day. */
export function CalendarScreen() {
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [onlyTracked, setOnlyTracked] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Snapshot of "now" taken at load time (keeps render pure).
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const tracked = await listTitles('all');
      setItems(await loadAiringCalendar(tracked));
      setNow(Date.now());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося завантажити розклад');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void load().then(() => {
        if (!cancelled) setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }, [load]),
  );

  const sections = useMemo(
    () => groupCalendar(items, { onlyTracked, now }),
    [items, onlyTracked, now],
  );
  const trackedCount = useMemo(() => items.filter((i) => i.tracked).length, [items]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.toolbar}>
        <Pressable
          style={[styles.chip, onlyTracked && styles.chipActive]}
          onPress={() => setOnlyTracked(true)}
        >
          <Text style={[styles.chipText, onlyTracked && styles.chipTextActive]}>
            Мої ({trackedCount})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.chip, !onlyTracked && styles.chipActive]}
          onPress={() => setOnlyTracked(false)}
        >
          <Text style={[styles.chipText, !onlyTracked && styles.chipTextActive]}>
            Усі ({items.length})
          </Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <SectionList
        sections={sections}
        keyExtractor={(item) => String(item.slot.id)}
        stickySectionHeadersEnabled
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
        contentContainerStyle={sections.length ? styles.list : styles.emptyContainer}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {onlyTracked
              ? 'Немає ваших тайтлів у розкладі на найближчі два тижні. Розклад працює для тайтлів, зіставлених з AniHub (відбувається поступово у фоні).'
              : 'Розклад порожній або недоступний.'}
          </Text>
        }
        renderSectionHeader={({ section }) => (
          <Text style={styles.dayHeader}>{section.title}</Text>
        )}
        renderItem={({ item }) => {
          const aired = item.slot.airingAtMs <= now;
          const url = item.anitubeUrl;
          return (
            <Pressable
              disabled={!url}
              onPress={() => url && openWatch({ titleId: null, url, name: item.name })}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Text style={[styles.time, aired && styles.muted]}>{timeOf(item.slot.airingAtMs)}</Text>
              <View style={styles.meta}>
                <Text style={styles.name} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.sub}>
                  {item.slot.episode}-та серія{aired ? ' · вийшла' : ''}
                  {!url ? ' · немає на AniTube' : ''}
                </Text>
              </View>
              {item.tracked ? <Text style={styles.badge}>моє</Text> : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  toolbar: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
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
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.text,
  },
  error: {
    color: colors.danger,
    marginBottom: spacing.sm,
  },
  list: {
    paddingBottom: spacing.xl,
  },
  dayHeader: {
    color: colors.accent,
    fontWeight: '700',
    fontSize: 14,
    paddingVertical: spacing.sm,
    backgroundColor: colors.bg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  pressed: {
    opacity: 0.85,
  },
  time: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 15,
    width: 48,
  },
  muted: {
    color: colors.textMuted,
  },
  meta: {
    flex: 1,
    gap: 2,
  },
  name: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  sub: {
    color: colors.textMuted,
    fontSize: 12,
  },
  badge: {
    color: '#1a1408',
    backgroundColor: colors.badge,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  empty: {
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 22,
  },
});
