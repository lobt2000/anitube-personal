import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { MIN_BACKGROUND_INTERVAL_MS, isBackgroundCheckDue } from '../anitube/constants';
import { getSetting, setSetting } from '../db/database';
import { checkAllTitlesForUpdates } from './updater';

export const BACKGROUND_UPDATE_TASK = 'ANITUBE_PERSONAL_UPDATE';
const BG_IMPL_KEY = 'background_task_impl';
const INTERVAL_MINUTES = Math.ceil(MIN_BACKGROUND_INTERVAL_MS / 60_000);
/** Changes with the interval, so existing installs register again with the new one. */
const BG_IMPL = `expo-background-task:${INTERVAL_MINUTES}`;
const LAST_RUN_KEY = 'last_background_check_at';

let defined = false;

/** Must run at module scope on app start (before registration / OS wake-ups). */
export function defineBackgroundTask(): void {
  if (defined) return;
  defined = true;

  TaskManager.defineTask(BACKGROUND_UPDATE_TASK, async () => {
    try {
      const now = Date.now();
      if (!isBackgroundCheckDue(await getSetting(LAST_RUN_KEY), now)) {
        return BackgroundTask.BackgroundTaskResult.Success;
      }
      await setSetting(LAST_RUN_KEY, new Date(now).toISOString());
      await checkAllTitlesForUpdates({ notify: true });
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

defineBackgroundTask();

export async function registerBackgroundUpdates(): Promise<void> {
  const status = await BackgroundTask.getStatusAsync();
  if (status === BackgroundTask.BackgroundTaskStatus.Restricted) return;

  const registered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_UPDATE_TASK);
  // Installs upgraded from expo-background-fetch have the same task name registered
  // with the old consumer, and older versions used a shorter interval; re-register once.
  const impl = await getSetting(BG_IMPL_KEY);
  if (registered && impl === BG_IMPL) return;
  if (registered) {
    try {
      await TaskManager.unregisterTaskAsync(BACKGROUND_UPDATE_TASK);
    } catch {
      // already gone
    }
  }

  await BackgroundTask.registerTaskAsync(BACKGROUND_UPDATE_TASK, {
    // expo-background-task takes MINUTES (OS minimum is 15).
    minimumInterval: INTERVAL_MINUTES,
  });
  await setSetting(BG_IMPL_KEY, BG_IMPL);
}
