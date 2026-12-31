import { fetchAnimeMetadata, fetchMyListPage } from '../anitube/fetch';
import { LIST_DEFS, normalizeUsername } from '../anitube/lists';
import { getAiringSchedule } from '../anihub/client';
import {
  findAiringOnAniTube,
  matchScheduleToTitles,
  prioritizeTitlesBySchedule,
  reminderCandidates,
  type TrackedAiring,
} from '../anihub/schedule';
import { getSetting, getUsername, setSetting } from '../db/settings';
import {
  applyDubEpisodes,
  applyEpisodeUpdate,
  applyParsedPage,
  forgetDubEpisodes,
  healPlaceholderTitles,
  listTitles,
  markFullCheck,
  setTitleStatus,
  upsertTitleFromParsed,
} from '../db/titles';
import type { AniHubAiringSlot, ParsedAnime, TitleRow, TitleStatus } from '../db/types';
import { errorMessage } from '../lib/errorMessage';
import { dubEpisodes, parseLabels, teamOf } from '../lib/tracks';
import { collectListCards, planUpdateChecks, wronglyCompleted, type ListCard } from './listCheck';
import { mergeNotices } from './notificationContent';
import { notifyUpdates, scheduleAiringReminders } from './notifications';
import { getSiteSyncState, queueTitleForSite, syncToSite } from './siteSync';
import { emitUpdateProgress } from './updateProgress';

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

/** Schedule titles to look for on AniTube per scan (each costs a request or two). */
const SCHEDULE_LOOKUPS_PER_SCAN = 6;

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
  return addParsedTitle(await fetchAnimeMetadata(url, { urgent: true }), options);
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

/** Run an optional step: when it fails, the scan goes on without it. */
async function optional(step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch {
    // Tried again on the next scan.
  }
}

/** What to check: the active titles, plus those the one-time repair just moved back. */
async function collectTitles(): Promise<{ titles: TitleRow[]; cards: Map<string, ListCard> }> {
  const all = await listTitles('all');
  let titles = all.filter((t) => ACTIVE_STATUSES.has(t.status));
  const restorePending = !(await getSetting(RESTORE_DONE_KEY));
  if (!titles.length && !restorePending) return { titles, cards: new Map() };

  // List pages first: a few requests cover a whole list; the rest get their own page.
  const cards = await collectActiveListCards();
  if (restorePending) {
    await optional(async () => {
      titles = [...titles, ...(await restoreWronglyCompleted(all, cards))];
    });
  }
  return { titles, cards };
}

/** Read the title's own page and store everything it says. */
async function checkFullPage(row: TitleRow) {
  const parsed = await fetchAnimeMetadata(row.anitube_url);
  const outcome = await applyParsedPage(row.id, parsed);
  await markFullCheck(row.id);
  return { ...outcome, dub: await checkDub(row, parsed) };
}

type Checked = { increased: boolean; title: TitleRow; dub?: DubUpdate | null };

async function checkTitles(
  titles: TitleRow[],
  cards: Map<string, ListCard>,
): Promise<UpdateResult> {
  const result: UpdateResult = { checked: 0, updated: [], dubs: [], errors: [] };
  const report = () =>
    emitUpdateProgress({ done: result.checked + result.errors.length, total: titles.length });
  /** Count one title's check; a failure is recorded, not thrown. */
  const check = async (row: TitleRow, update: () => Promise<Checked>) => {
    try {
      const { increased, title, dub } = await update();
      result.checked += 1;
      if (dub) result.dubs.push(dub);
      if (increased) {
        const current = title.episodes_current;
        result.updated.push({ title, previous: row.episodes_current, current });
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
    await check(row, () => checkFullPage(row));
    report();
  }
  return result;
}

/** Failed titles by the names they have now: a placeholder may just have been fixed. */
async function refreshErrorNames(errors: UpdateResult['errors']): Promise<void> {
  if (!errors.length) return;
  const names = new Map((await listTitles('all')).map((row) => [row.anitube_url, row.name]));
  for (const error of errors) error.name = names.get(error.url) ?? error.name;
}

/** Muted titles are still checked (NEW badge) but never notify. */
async function notifyAbout(result: UpdateResult): Promise<void> {
  const episodes = result.updated
    .filter(({ title }) => !title.notify_muted)
    .map(({ title, current }) => ({ id: title.id, name: title.name, episodesCurrent: current }));
  const dubs = result.dubs
    .filter(({ title }) => !title.notify_muted)
    .map(({ title, team, episodes }) => ({ id: title.id, name: title.name, team, episodes }));
  await notifyUpdates(mergeNotices(episodes, dubs));
}

async function scan(): Promise<UpdateResult> {
  // Running, count not known yet (list pages and the AniHub schedule come first).
  emitUpdateProgress({ done: 0, total: 0 });
  // List changes still waiting for AniTube go out alongside the scan.
  void syncToSite().catch(() => undefined);
  const { titles: found, cards } = await collectTitles();

  // AniHub airing schedule: check mapped titles that air soon first.
  let titles = found;
  let airing: TrackedAiring[] = [];
  let slots: AniHubAiringSlot[] = [];
  await optional(async () => {
    slots = await getAiringSchedule({ onlyUkrainian: true });
    airing = await matchScheduleToTitles(slots, found);
    titles = prioritizeTitlesBySchedule(found, airing);
  });

  const result = await checkTitles(titles, cards);

  // An all-failed (e.g. offline) scan must not look like a fresh check.
  if (result.checked > 0) {
    await optional(() => setSetting('last_update_check_at', new Date().toISOString()));
  }
  await optional(healPlaceholderTitles);
  await refreshErrorNames(result.errors);

  if (wantNotify) await notifyAbout(result);
  await optional(async () => {
    if (await findAiringOnAniTube(slots, found, { limit: SCHEDULE_LOOKUPS_PER_SCAN })) {
      airing = await matchScheduleToTitles(slots, found);
    }
  });
  const mutedUrls = new Set(titles.filter((t) => t.notify_muted).map((t) => t.anitube_url));
  const remindable = airing.filter((a) => !mutedUrls.has(a.anitubeUrl));
  if (wantNotify && remindable.length) {
    await optional(() => scheduleAiringReminders(reminderCandidates(remindable)));
  }

  // Changes queued during the scan (sync shares the same request queue).
  await optional(syncToSite);
  return result;
}

let inFlight: Promise<UpdateResult> | null = null;
/** Someone who joined the running scan may want notifications: read when it is time for them. */
let wantNotify = false;

/** One scan at a time: whoever asks while it runs gets the same one. */
export function checkAllTitlesForUpdates(options?: { notify?: boolean }): Promise<UpdateResult> {
  wantNotify = wantNotify || (options?.notify ?? false);
  inFlight ??= scan().finally(() => {
    inFlight = null;
    wantNotify = false;
    emitUpdateProgress(null);
  });
  return inFlight;
}
