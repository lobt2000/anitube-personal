import { fetchAnimeMetadata } from '../anitube/fetch';
import {
  fetchAiringScheduleSafe,
  matchScheduleToTitles,
  prioritizeTitlesBySchedule,
  reminderCandidates,
} from '../anihub/schedule';
import {
  applyEpisodeUpdate,
  getDb,
  healPlaceholderTitles,
  listTitles,
  setTitleStatus,
  upsertTitleFromParsed,
} from '../db/database';
import type { TitleRow, TitleStatus } from '../db/types';
import { notifyUpdates, scheduleAiringReminders } from './notifications';

async function refreshSimilar(
  titleId: number,
  parsed: Awaited<ReturnType<typeof fetchAnimeMetadata>>,
) {
  const db = await getDb();
  await db.runAsync('DELETE FROM similar_cache WHERE from_title_id = ?', [titleId]);
  for (const item of parsed.similar) {
    await db.runAsync(
      `INSERT OR IGNORE INTO similar_cache (from_title_id, related_url, related_name, related_poster)
       VALUES (?, ?, ?, ?)`,
      [titleId, item.url, item.name, item.posterUrl],
    );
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
  const title = await upsertTitleFromParsed(parsed);
  if (options?.status) {
    await setTitleStatus(title.id, options.status);
    return { ...title, status: options.status };
  }
  return title;
}

let inFlight: Promise<UpdateResult> | null = null;
let wantNotify = false;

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
      const all = await listTitles('all');
      // Notify mainly for active lists (watching / planned / legacy ongoing)
      let titles = all.filter((t) =>
        ['watching', 'planned', 'ongoing', 'on_hold'].includes(t.status),
      );

      // AniHub airing schedule: check mapped titles that air soon first (optional).
      let trackedAiring: Awaited<ReturnType<typeof matchScheduleToTitles>> = [];
      try {
        const slots = await fetchAiringScheduleSafe();
        trackedAiring = await matchScheduleToTitles(slots, titles);
        titles = prioritizeTitlesBySchedule(titles, trackedAiring);
      } catch {
        // Schema/API issues must not block AniTube list updates.
      }

      const result: UpdateResult = { checked: 0, updated: [], errors: [] };

      let index = 0;
      async function worker() {
        while (index < titles.length) {
          const currentIndex = index++;
          const row = titles[currentIndex];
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
            await refreshSimilar(row.id, parsed);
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
        }
      }

      await Promise.all(
        Array.from({ length: Math.min(concurrency, titles.length || 1) }, () =>
          worker(),
        ),
      );
      await healPlaceholderTitles();
      if (result.errors.length) {
        const fresh = await listTitles('all');
        const byUrl = new Map(fresh.map((row) => [row.anitube_url, row.name]));
        for (const err of result.errors) {
          const healed = byUrl.get(err.url);
          if (healed) err.name = healed;
        }
      }

      if (wantNotify && result.updated.length > 0) {
        await notifyUpdates(
          result.updated.map((u) => ({
            name: u.title.name,
            episodesCurrent: u.current,
          })),
        );
      }

      // Background only: schedule soft reminders from AniHub airing (mapped titles).
      if (wantNotify && trackedAiring.length) {
        try {
          await scheduleAiringReminders(reminderCandidates(trackedAiring));
        } catch {
          // optional — never fail the update scan
        }
      }

      return result;
    } finally {
      inFlight = null;
      wantNotify = false;
    }
  })();

  return inFlight;
}
