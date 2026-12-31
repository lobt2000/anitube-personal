import { postMyListStatus } from '../anitube/fetch';
import { siteStatusId } from '../anitube/myLists';
import { titleNewsId } from '../anitube/parser';
import { getDb } from '../db/connection';
import { getTitleById, setTitleStatus } from '../db/titles';
import {
  countSiteQueue,
  enqueueSiteStatus,
  flushSiteQueue,
  lastSiteQueueError,
  type FlushOutcome,
} from '../db/siteSyncQueue';
import type { TitleStatus } from '../db/types';
import { cancelAiringReminders } from './notifications';

/**
 * App → AniTube: list changes the user makes in the app also go to their AniTube
 * lists. Changes wait in a queue until the site accepts them (offline, logged out
 * and rate-limited changes are kept and retried).
 *
 * Not sent: the app's own pick for a title added without one (a finished series
 * lands in «Переглянуто»), imports from the site, backup restores and deletions.
 */

/** The user moved a title to another list. */
export async function changeTitleStatus(id: number, status: TitleStatus): Promise<void> {
  await setTitleStatus(id, status);
  if (status === 'completed' || status === 'dropped') {
    const title = await getTitleById(id);
    if (title) void cancelAiringReminders(title.anitube_url);
  }
  await queueTitleForSite(id);
}

/** Queue the title's current list for AniTube and start sending. */
export async function queueTitleForSite(id: number): Promise<void> {
  const title = await getTitleById(id);
  if (!title) return;
  const newsId = titleNewsId(title);
  if (!newsId) return;
  await enqueueSiteStatus(await getDb(), {
    newsId,
    statusId: siteStatusId(title.status),
    name: title.name,
  });
  void syncToSite().catch(() => undefined);
}

let flushing: Promise<FlushOutcome> | null = null;
/** Set when something is queued during a flush, so the flush runs once more. */
let dirty = false;

/** Send what is queued. Concurrent callers share one run. */
export function syncToSite(): Promise<FlushOutcome> {
  dirty = true;
  flushing ??= (async () => {
    try {
      const db = await getDb();
      let outcome: FlushOutcome;
      do {
        dirty = false;
        outcome = await flushSiteQueue(db, postMyListStatus);
      } while (dirty && outcome.stoppedBy === null);
      return outcome;
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

export type SiteSyncState = { pending: number; lastError: string | null };

export async function getSiteSyncState(): Promise<SiteSyncState> {
  const db = await getDb();
  const [pending, lastError] = await Promise.all([countSiteQueue(db), lastSiteQueueError(db)]);
  return { pending, lastError };
}
