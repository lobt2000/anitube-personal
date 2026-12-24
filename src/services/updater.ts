import { fetchAnimeMetadata, fetchMyListPage } from '../anitube/fetch';
import { LIST_DEFS, normalizeUsername } from '../anitube/lists';
import {
  fetchAiringScheduleSafe,
  matchScheduleToTitles,
  prioritizeTitlesBySchedule,
  reminderCandidates,
  type TrackedAiring,
} from '../anihub/schedule';
import {
  applyEpisodeUpdate,
  getSetting,
  healPlaceholderTitles,
  listTitles,
  markFullCheck,
  parseGenres,
  replaceSimilar,
  setSetting,
  setTitleStatus,
  upsertTitleFromParsed,
} from '../db/database';
import type { TitleRow, TitleStatus } from '../db/types';
import { collectListCards, planUpdateChecks, type ListCard } from './listCheck';
import { notifyUpdates, scheduleAiringReminders } from './notifications';
import { queueTitleForSite, syncToSite } from './siteSync';

/** Lists whose titles we poll for new episodes. */
const ACTIVE_STATUSES = new Set<TitleStatus>(['watching', 'planned', 'ongoing', 'on_hold']);

/** The same lists on AniTube (/mylists/<nick>/<path>/). */
const ACTIVE_LIST_PATHS = LIST_DEFS.filter((d) => ACTIVE_STATUSES.has(d.status)).map((d) => d.path);

/** Titles per scan that get their own page even though a list page covered them. */
const FULL_REFRESH_PER_SCAN = 6;

/** Episode counts from the user's AniTube list pages; empty without a nick or login. */
async function collectActiveListCards(): Promise<Map<string, ListCard>> {
  try {
    const username = normalizeUsername((await getSetting('anitube_username')) ?? '');
    if (!username) return new Map();
    return await collectListCards(
      (path, page) => fetchMyListPage(username, path, page),
      ACTIVE_LIST_PATHS,
    );
  } catch {
    return new Map();
  }
}

export type UpdateResult = {
  checked: number;
  updated: { title: TitleRow; previous: number; current: number }[];
  errors: { url: string; name: string; message: string }[];
};

export async function addTitleByUrl(
  url: string,
  options?: { status?: TitleStatus },
): Promise<TitleRow> {
  const parsed = await fetchAnimeMetadata(url);
  let title = await upsertTitleFromParsed(parsed);
  if (options?.status) {
    if (options.status !== title.status) {
      await setTitleStatus(title.id, options.status);
      title = { ...title, status: options.status };
    }
    // The user picked the list: put it in the same list on AniTube. Without a pick
    // the status is the app's guess (a finished series lands in «Переглянуто»).
    await queueTitleForSite(title.id);
  }
  return title;
}

let inFlight: Promise<UpdateResult> | null = null;
let wantNotify = false;

/** Titles checked so far in the running scan. */
export type UpdateProgress = { done: number; total: number };

let progress: UpdateProgress | null = null;
const progressListeners = new Set<(progress: UpdateProgress | null) => void>();

function emitProgress(next: UpdateProgress | null): void {
  progress = next;
  for (const listener of progressListeners) {
    try {
      listener(next);
    } catch {
      // A screen's listener must not break the scan.
    }
  }
}

/**
 * Follow the scan, whoever started it (app launch, pull-to-refresh, background).
 * The listener gets the current state right away, then null when the scan ends.
 */
export function subscribeUpdateProgress(
  listener: (progress: UpdateProgress | null) => void,
): () => void {
  progressListeners.add(listener);
  listener(progress);
  return () => {
    progressListeners.delete(listener);
  };
}

export async function checkAllTitlesForUpdates(options?: {
  notify?: boolean;
  concurrency?: number;
}): Promise<UpdateResult> {
  wantNotify = wantNotify || (options?.notify ?? false);
  if (inFlight) return inFlight;

  // Keep at 1 by default: AniTube rate-limits aggressive parallel refresh (HTTP 429).
  const concurrency = options?.concurrency ?? 1;

  inFlight = (async () => {
    try {
      // Running, count not known yet (the AniHub schedule is read first).
      emitProgress({ done: 0, total: 0 });
      // List changes still waiting for AniTube go out alongside the scan.
      void syncToSite().catch(() => undefined);
      const all = await listTitles('all');
      // Notify mainly for active lists (watching / planned / legacy ongoing)
      let titles = all.filter((t) => ACTIVE_STATUSES.has(t.status));

      // AniHub airing schedule: check mapped titles that air soon first (optional).
      let trackedAiring: TrackedAiring[] = [];
      try {
        const slots = await fetchAiringScheduleSafe();
        trackedAiring = await matchScheduleToTitles(slots, titles);
        titles = prioritizeTitlesBySchedule(titles, trackedAiring);
      } catch {
        // Schema/API issues must not block AniTube list updates.
      }

      const result: UpdateResult = { checked: 0, updated: [], errors: [] };
      const report = () =>
        emitProgress({ done: result.checked + result.errors.length, total: titles.length });

      // List pages first: a few requests cover a whole list; the rest get their own page.
      const cards = titles.length ? await collectActiveListCards() : new Map<string, ListCard>();
      const plan = planUpdateChecks(titles, cards, FULL_REFRESH_PER_SCAN);
      report();

      for (const { row, card } of plan.fromList) {
        try {
          const previous = row.episodes_current;
          const { increased, title } = await applyEpisodeUpdate(
            row.id,
            card.episodesCurrent,
            card.episodesTotal,
            row.name,
            row.poster_url,
            parseGenres(row),
            row.news_id ?? card.newsId,
          );
          result.checked += 1;
          if (increased) {
            result.updated.push({ title, previous, current: title.episodes_current });
          }
        } catch (error) {
          result.errors.push({
            url: row.anitube_url,
            name: row.name,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
      report();

      const fullTitles = plan.fullFetch;
      let index = 0;
      async function worker() {
        while (index < fullTitles.length) {
          const currentIndex = index++;
          const row = fullTitles[currentIndex];
          try {
            const parsed = await fetchAnimeMetadata(row.anitube_url);
            const previous = row.episodes_current;
            const { increased, title } = await applyEpisodeUpdate(
              row.id,
              parsed.episodesCurrent,
              parsed.episodesTotal,
              parsed.name,
              parsed.posterUrl,
              parsed.genres,
              parsed.newsId,
            );
            await replaceSimilar(row.id, parsed.similar);
            await markFullCheck(row.id);
            result.checked += 1;
            if (increased) {
              result.updated.push({
                title,
                previous,
                current: parsed.episodesCurrent,
              });
            }
          } catch (error) {
            result.errors.push({
              url: row.anitube_url,
              name: row.name,
              message: error instanceof Error ? error.message : String(error),
            });
          }
          report();
        }
      }

      await Promise.all(
        Array.from({ length: Math.min(concurrency, fullTitles.length || 1) }, () =>
          worker(),
        ),
      );
      // An all-failed (e.g. offline) scan must not look like a fresh check.
      if (result.checked > 0) {
        try {
          await setSetting('last_update_check_at', new Date().toISOString());
        } catch {
          // Only feeds the "checked ago" label; must not break the scan.
        }
      }
      try {
        await healPlaceholderTitles();
      } catch {
        // Cosmetic name fix-up must not discard the scan results / notifications.
      }
      if (result.errors.length) {
        const fresh = await listTitles('all');
        const byUrl = new Map(fresh.map((row) => [row.anitube_url, row.name]));
        for (const err of result.errors) {
          const healed = byUrl.get(err.url);
          if (healed) err.name = healed;
        }
      }

      // Muted titles are still checked (NEW badge) but never notify.
      const audible = result.updated.filter((u) => !u.title.notify_muted);
      if (wantNotify && audible.length > 0) {
        await notifyUpdates(
          audible.map((u) => ({
            name: u.title.name,
            episodesCurrent: u.current,
          })),
        );
      }

      // Background only: schedule soft reminders from AniHub airing (mapped titles).
      const mutedUrls = new Set(titles.filter((t) => t.notify_muted).map((t) => t.anitube_url));
      const remindable = trackedAiring.filter((a) => !mutedUrls.has(a.anitubeUrl));
      if (wantNotify && remindable.length) {
        try {
          await scheduleAiringReminders(reminderCandidates(remindable));
        } catch {
          // optional — never fail the update scan
        }
      }

      // Changes queued during the scan (sync shares the same request queue).
      try {
        await syncToSite();
      } catch {
        // Retried on the next scan; must not fail the update check.
      }

      return result;
    } finally {
      inFlight = null;
      wantNotify = false;
      emitProgress(null);
    }
  })();

  return inFlight;
}
