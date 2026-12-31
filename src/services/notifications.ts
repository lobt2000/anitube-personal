import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  AIRING_REMINDER_DELAY_MS,
  type TrackedAiring,
} from '../anihub/schedulePriority';
import { getSetting, setSetting } from '../db/settings';
import {
  buildUpdateNotificationContent,
  type UpdateNotice,
} from './notificationContent';

const AIRING_REMINDERS_KEY = 'anihub_airing_reminders_v1';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function ensureNotificationPermissions(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

/** Show the system prompt only if the user has never answered it. */
export async function askNotificationsIfUndetermined(): Promise<void> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'undetermined') await Notifications.requestPermissionsAsync();
  } catch {
    // Optional prompt; never block the caller.
  }
}

export async function notifyUpdates(updates: UpdateNotice[]): Promise<void> {
  const content = buildUpdateNotificationContent(updates);
  if (!content) return;

  const granted = await ensureNotificationPermissions();
  if (!granted) return;

  await Notifications.scheduleNotificationAsync({
    content: {
      title: content.title,
      body: content.body,
      data: content.data,
    },
    // SDK 58: immediate delivery + Android channel via ChannelAwareTriggerInput
    trigger: { channelId: 'updates' },
  });
}

export async function configureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync('updates', {
      name: 'Оновлення серій',
      // AndroidImportance.DEFAULT === 3; numeric avoids import/namespace lint noise in Expo Go typings.
      importance: 3,
    });
  } catch {
    // Expo Go rejects channel setup with a native null error. The list still loads.
  }
}

async function loadScheduledReminderIds(): Promise<Set<number>> {
  const raw = await getSetting(AIRING_REMINDERS_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map(Number).filter((n) => Number.isFinite(n)));
  } catch {
    return new Set();
  }
}

/**
 * Take back the reminders of a title the user deleted, muted or no longer follows.
 * Never throws: they are optional.
 */
export async function cancelAiringReminders(anitubeUrl: string): Promise<void> {
  try {
    const cancelled = new Set<number>();
    for (const { identifier, content } of await Notifications.getAllScheduledNotificationsAsync()) {
      if (content.data?.kind !== 'anihub_airing' || content.data.anitubeUrl !== anitubeUrl) continue;
      await Notifications.cancelScheduledNotificationAsync(identifier);
      cancelled.add(Number(content.data.scheduleId));
    }
    if (!cancelled.size) return;
    // Forgotten here too, so they are set again if the title comes back.
    const kept = [...(await loadScheduledReminderIds())].filter((id) => !cancelled.has(id));
    await setSetting(AIRING_REMINDERS_KEY, JSON.stringify(kept));
  } catch {
    // They will fire as before.
  }
}

/**
 * Schedule local reminders for mapped titles on AniHub airing schedule.
 * Fires ~45 min after air time (JP schedule) so AniTube may already have the ep.
 * Deduped by AniHub schedule entry id. Does not replace AniTube episode digests.
 */
export async function scheduleAiringReminders(
  candidates: TrackedAiring[],
): Promise<number> {
  if (!candidates.length) return 0;
  const granted = await ensureNotificationPermissions();
  if (!granted) return 0;

  const already = await loadScheduledReminderIds();
  const now = Date.now();
  let scheduled = 0;
  const nextIds = new Set(already);

  for (const item of candidates) {
    if (already.has(item.slot.id)) continue;
    let fireAt = item.slot.airingAtMs + AIRING_REMINDER_DELAY_MS;
    if (fireAt < now + 15_000) fireAt = now + 60_000;
    const ep = item.slot.episode;
    const name = item.titleName;
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'За розкладом AniHub',
          body: `«${name}»: серія ${ep} уже може бути на AniTube`,
          data: {
            kind: 'anihub_airing',
            scheduleId: item.slot.id,
            anitubeUrl: item.anitubeUrl,
            episode: ep,
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(fireAt),
          channelId: 'updates',
        },
      });
      nextIds.add(item.slot.id);
      scheduled += 1;
    } catch {
      // ignore single schedule failures
    }
  }

  if (scheduled > 0) {
    // Cap stored ids to avoid unbounded settings growth
    const trimmed = [...nextIds].slice(-200);
    await setSetting(AIRING_REMINDERS_KEY, JSON.stringify(trimmed));
  }
  return scheduled;
}
