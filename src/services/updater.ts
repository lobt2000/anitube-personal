import { fetchAnimeMetadata, fetchMyListPage } from '../anitube/fetch';
import { LIST_DEFS, normalizeUsername } from '../anitube/lists';
import { getAiringSchedule } from '../anihub/client';
import {
  matchScheduleToTitles,
  prioritizeTitlesBySchedule,
  reminderCandidates,
  type TrackedAiring,
} from '../anihub/schedule';
import {
  applyDubEpisodes,
  applyEpisodeUpdate,
  forgetDubEpisodes,
  getSetting,
  getUsername,
  healPlaceholderTitles,
  listTitles,
  markFullCheck,
  replaceSimilar,
  setSetting,
  setTitleStatus,
  upsertTitleFromParsed,
} from '../db/database';
import type { ParsedAnime, TitleRow, TitleStatus } from '../db/types';
import { errorMessage } from '../lib/errorMessage';
import { dubEpisodes, parseLabels, teamOf } from '../lib/tracks';
import { collectListCards, planUpdateChecks, wronglyCompleted, type ListCard } from './listCheck';
import { mergeNotices } from './notificationContent';
import { notifyUpdates, scheduleAiringReminders } from './notifications';
import { getSiteSyncState, queueTitleForSite, syncToSite } from './siteSync';

/** Lists whose titles we poll for new episodes. */
const ACTIVE_STATUSES = new Set<TitleStatus>(['watching', 'planned', 'on_hold']);

/** The same lists on AniTube (/mylists/<nick>/<path>/). */
const ACTIVE_LIST_PATHS = LIST_DEFS.filter((d) => ACTIVE_STATUSES.has(d.status)).map((d) => d.path);

const WATCHING_PATH = LIST_DEFS.find((d) => d.status === 'watching')!.path;

/** Set once the titles that 1.2.0's checks wrongly filed under «Переглянуто» are back. */
const RESTORE_DONE_KEY = 'restored_wrongly_completed_v1';

/**
 * One-time repair: put titles an update check moved to «Переглянуто» back in
 * «Переглядаю» (AniTube never saw the move, so nothing is sent). Runs once the
 * AniTube «Переглядаю» list was read and no list change is still on its way there
 * (the list pages would not show it yet); returns the titles it moved back.
 */
async function restoreWronglyCompleted(
  all: TitleRow[],
  cards: Map<string, ListCard>,
): Promise<TitleRow[]> {
  if (![...cards.values()].some((card) => card.path === WATCHING_PATH)) return [];
  if ((await getSiteSyncState()).pending > 0) return [];
  const restored = wronglyCompleted(all, cards, WATCHING_PATH);
  for (const row of restored) await setTitleStatus(row.id, 'watching');
  await setSetting(RESTORE_DONE_KEY, new Date().toISOString());
  return restored.map((row) => ({ ...row, status: 'watching' }));
}

/** Titles per scan that get their own page even though a list page covered them. */
const FULL_REFRESH_PER_SCAN = 6;

/** More of them for titles whose dub is behind (each costs a request, one per 2 s). */
const DUB_CHECKS_PER_SCAN = 10;

/** A new episode in the dub the user watches this title in. */
export type DubUpdate = { title: TitleRow; team: string; episodes: number };

async function checkDub(title: TitleRow, parsed: ParsedAnime): Promise<DubUpdate | null> {
  const labels = parseLabels(title.track_json);
  const team = labels && teamOf(labels);
  // No «Додано» line at all may be a changed page, not a gone dub.
  if (!team || !parsed.dubs.length) return null;
  const episodes = dubEpisodes(parsed.dubs, labels);
  if (episodes == null) {
    await forgetDubEpisodes(title.id);
    return null;
  }
  return (await applyDubEpisodes(title.id, episodes)) ? { title, team, episodes } : null;
}

/** Episode counts from the user's AniTube list pages; empty without a nick or login. */
async function collectActiveListCards(): Promise<Map<string, ListCard>> {
  try {
    const username = normalizeUsername((await getUsername()) ?? '');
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
  dubs: DubUpdate[];
  errors: { url: string; name: string; message: string }[];
};

export async function addTitleByUrl(
  url: string,
  options?: { status?: TitleStatus },
): Promise<TitleRow> {
  return addParsedTitle(await fetchAnimeMetadata(url), options);
}

/** Same, for a title page that was already read. */
export async function addParsedTitle(
  parsed: ParsedAnime,
  options?: { status?: TitleStatus },
): Promise<TitleRow> {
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
}): Promise<UpdateResult> {
  wantNotify = wantNotify || (options?.notify ?? false);
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      // Running, count not known yet (list pages and the AniHub schedule come first).
      emitProgress({ done: 0, total: 0 });
      // List changes still waiting for AniTube go out alongside the scan.
      void syncToSite().catch(() => undefined);
      const all = await listTitles('all');
      // Notify mainly for active lists (watching / planned / on hold)
      let titles = all.filter((t) => ACTIVE_STATUSES.has(t.status));
      const restorePending = !(await getSetting(RESTORE_DONE_KEY));

      // List pages first: a few requests cover a whole list; the rest get their own page.
      const cards =
        titles.length || restorePending
          ? await collectActiveListCards()
          : new Map<string, ListCard>();
      if (restorePending) {
        try {
          titles = [...titles, ...(await restoreWronglyCompleted(all, cards))];
        } catch {
          // Retried on the next scan; must not block the update check.
        }
      }

      // AniHub airing schedule: check mapped titles that air soon first (optional).
      let trackedAiring: TrackedAiring[] = [];
      try {
        const slots = await getAiringSchedule({ onlyUkrainian: true });
        trackedAiring = await matchScheduleToTitles(slots, titles);
        titles = prioritizeTitlesBySchedule(titles, trackedAiring);
      } catch {
        // Schema/API issues must not block AniTube list updates.
      }

      const result: UpdateResult = { checked: 0, updated: [], dubs: [], errors: [] };
      const report = () =>
        emitProgress({ done: result.checked + result.errors.length, total: titles.length });
      /** Count one title's check; a failure is recorded, not thrown. */
      const check = async (row: TitleRow, update: () => Promise<{ increased: boolean; title: TitleRow }>) => {
        try {
          const { increased, title } = await update();
          result.checked += 1;
          if (increased) {
            result.updated.push({ title, previous: row.episodes_current, current: title.episodes_current });
          }
        } catch (error) {
          result.errors.push({ url: row.anitube_url, name: row.name, message: errorMessage(error) });
        }
      };

      const plan = planUpdateChecks(titles, cards, FULL_REFRESH_PER_SCAN, DUB_CHECKS_PER_SCAN);
      report();

      for (const { row, card } of plan.fromList) {
        // A list card only has counts: name, poster and genres stay as stored.
        await check(row, () =>
          applyEpisodeUpdate(row.id, {
            episodesCurrent: card.episodesCurrent,
            episodesTotal: card.episodesTotal,
            newsId: row.news_id ?? card.newsId,
          }),
        );
      }
      report();

      // One at a time: AniTube rate-limits parallel requests (HTTP 429).
      for (const row of plan.fullFetch) {
        await check(row, async () => {
          const parsed = await fetchAnimeMetadata(row.anitube_url);
          const outcome = await applyEpisodeUpdate(row.id, {
            episodesCurrent: parsed.episodesCurrent,
            episodesTotal: parsed.episodesTotal,
            newsId: parsed.newsId,
            name: parsed.name,
            posterUrl: parsed.posterUrl,
            genres: parsed.genres,
          });
          await replaceSimilar(row.id, parsed.similar);
          await markFullCheck(row.id);
          const dub = await checkDub(row, parsed);
          if (dub) result.dubs.push(dub);
          return outcome;
        });
        report();
      }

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
      if (wantNotify) {
        await notifyUpdates(
          mergeNotices(
            result.updated
              .filter((u) => !u.title.notify_muted)
              .map((u) => ({ id: u.title.id, name: u.title.name, episodesCurrent: u.current })),
            result.dubs
              .filter((d) => !d.title.notify_muted)
              .map((d) => ({
                id: d.title.id,
                name: d.title.name,
                team: d.team,
                episodes: d.episodes,
              })),
          ),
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
