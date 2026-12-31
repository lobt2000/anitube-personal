import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { groupCalendar, type CalendarItem } from '../anihub/calendar';
import { getAiringSchedule } from '../anihub/client';
import { annotateSchedule, findAiringOnAniTube } from '../anihub/schedule';
import { DayHeader } from '../components/DayHeader';
import { listContent, screenStyles } from '../components/screenStyles';
import { SkeletonList } from '../components/SkeletonCard';
import { listTitles } from '../db/titles';
import type { AniHubAiringSlot } from '../db/types';
import { describeSiteError, errorMessage } from '../lib/errorMessage';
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

  /** AniTube is being searched for shows whose page is not known yet. */
  const [searching, setSearching] = useState(false);
  const searchingRef = useRef(false);

  const search = useCallback(async (slots: AniHubAiringSlot[]) => {
    if (searchingRef.current) return;
    searchingRef.current = true;
    setSearching(true);
    // Read again each time: the user may have changed the lists meanwhile.
    const show = async () => setItems(await annotateSchedule(slots, await listTitles('all')));
    try {
      await findAiringOnAniTube(slots, await listTitles('all'), {
        onFound: () => void show().catch(() => undefined),
      });
      await show();
    } catch {
      // Offline or blocked: tried again the next time the screen opens.
    } finally {
      searchingRef.current = false;
      setSearching(false);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const slots = await getAiringSchedule({ onlyUkrainian: true });
      const loaded = await annotateSchedule(slots, await listTitles('all'));
      setItems(loaded);
      setNow(Date.now());
      setError(null);
      if (loaded.some((item) => !item.anitubeUrl)) void search(slots);
    } catch (e) {
      setError(`Розклад не завантажився: ${describeSiteError(errorMessage(e), 'AniHub')}`);
    }
  }, [search]);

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
      <View style={screenStyles.container}>
        <SkeletonList />
      </View>
    );
  }

  return (
    <View style={screenStyles.container}>
      <View style={styles.toolbar}>
        <Pressable
          style={[styles.chip, onlyTracked && styles.chipActive]}
          onPress={() => setOnlyTracked(true)}
          accessibilityRole="button"
          accessibilityState={{ selected: onlyTracked }}
        >
          <Text style={[styles.chipText, onlyTracked && styles.chipTextActive]}>
            Мої ({trackedCount})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.chip, !onlyTracked && styles.chipActive]}
          onPress={() => setOnlyTracked(false)}
          accessibilityRole="button"
          accessibilityState={{ selected: !onlyTracked }}
        >
          <Text style={[styles.chipText, !onlyTracked && styles.chipTextActive]}>
            Усі ({items.length})
          </Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {searching ? <Text style={styles.info}>Шукаю тайтли розкладу на AniTube…</Text> : null}

      <SectionList
        sections={sections}
        keyExtractor={(item) => String(item.slot.id)}
        stickySectionHeadersEnabled
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
            progressBackgroundColor={colors.surface}
          />
        }
        contentContainerStyle={listContent(sections)}
        ListEmptyComponent={
          <Text style={screenStyles.emptyText}>
            {onlyTracked
              ? 'У найближчі два тижні ваших тайтлів у розкладі немає. Тут є лише серії, які виходять з українською озвучкою.'
              : 'Розклад порожній або недоступний.'}
          </Text>
        }
        renderSectionHeader={({ section }) => <DayHeader title={section.title} />}
        renderItem={({ item }) => {
          const aired = item.slot.airingAtMs <= now;
          const url = item.anitubeUrl;
          return (
            <Pressable
              // Not matched with AniTube says nothing about its being there: look for it.
              onPress={() =>
                url
                  ? openWatch({ titleId: item.titleId, url, name: item.name })
                  : router.push({ pathname: '/add', params: { q: item.name } })
              }
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Text style={[styles.time, aired && styles.muted]}>{timeOf(item.slot.airingAtMs)}</Text>
              <View style={styles.meta}>
                <Text style={styles.name} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.sub}>
                  серія {item.slot.episode}
                  {aired ? ' · вийшла' : ''}
                  {!url ? ' · знайти на AniTube' : ''}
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
  info: {
    color: colors.accent,
    fontSize: 12,
    marginBottom: spacing.sm,
  },
  error: {
    color: colors.danger,
    marginBottom: spacing.sm,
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
});
