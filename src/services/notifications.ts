import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  buildUpdateNotificationContent,
  type UpdateNotice,
} from './notificationContent';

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

export async function notifyNewEpisodes(
  title: string,
  episodesCurrent: number,
): Promise<void> {
  const granted = await ensureNotificationPermissions();
  if (!granted) return;

  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Нова серія на AniTube',
      body: `${title}: зараз ${episodesCurrent}`,
      data: { title },
    },
    trigger: null,
  });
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
      importance: Notifications.AndroidImportance?.DEFAULT ?? 5,
    });
  } catch {
    // Expo Go rejects channel setup with a native null error. The list still loads.
  }
}
