# Notification digest redesign

## Goal

Stop local OS notification spam (~100 alerts on refresh/boot). System notifications come only from background fetch, as a single hybrid digest. Manual refresh and cold start still update the DB and in-app badges silently.

## Problem

`checkAllTitlesForUpdates({ notify: true })` runs on boot, pull-to-refresh, and background. For every title with `increased`, it calls `notifyNewEpisodes` immediately. There is no batching. `last_notified_episodes` is written on increase but never used as a notify gate. After import or stale episode counts, one refresh can fire one notification per title.

## Decisions

| Topic | Choice |
|-------|--------|
| When to show OS notifications | Background fetch only |
| Format | Hybrid: 1 title → personal; 2+ → one digest |
| Cold start | Silent check (`notify: false`) |
| Pull-to-refresh | Silent check |
| Catch-up after silent update | Advance `last_notified_episodes` on increase (absorb); BG will not re-alert those titles |
| In-app `has_unread` / NEW badge | Unchanged |
| Statuses scanned | `watching`, `planned`, `ongoing`, `on_hold` (unchanged) |

## Approach

Minimal trigger split + hybrid digest (no new policy service, no DB schema change).

## Triggers

| Trigger | Runs update scan | OS notification |
|---------|------------------|-----------------|
| Cold start (`App.tsx`) | yes | no |
| Pull-to-refresh (`OngoingScreen`) | yes | no |
| Background fetch | yes | yes (hybrid) |

Default for `checkAllTitlesForUpdates`: `notify: false` (today defaults to `true`).

## Hybrid digest

When `notify: true` and `updated.length > 0`, after the full scan completes:

- **1 title** → one notification: title `Нова серія на AniTube`, body `«Name»: зараз N`
- **2+ titles** → one digest: title `Нові серії на AniTube`, body like `5 тайтлів оновлено` plus up to ~3 names (`A, B, C…`)
- **0** → no notification

Replace per-title `notifyNewEpisodes` calls inside the worker with a single post-scan `notifyUpdates(updated)`.

Android: pass `channelId: 'updates'` (channel is already created in `configureAndroidChannel`).

## Catch-up, badges, concurrency

- Keep writing `last_notified_episodes = nextCurrent` in `applyEpisodeUpdate` when `increased`. Silent boot/refresh absorbs catch-up; later BG does not spam those increments.
- `has_unread` / NEW badge behavior unchanged.
- Coalesce concurrent `checkAllTitlesForUpdates` onto one shared in-flight promise (boot + refresh must not run two scans). Effective `notify` is the OR of all joined callers’ flags, so a silent foreground scan that overlaps background still produces at most one digest if BG joined; never two.

## Files

| File | Change |
|------|--------|
| `src/services/notifications.ts` | Add `notifyUpdates(updated[])`; hybrid content; `channelId` |
| `src/services/updater.ts` | Default `notify: false`; notify once after scan; mutex |
| `App.tsx` | `{ notify: false }` |
| `src/screens/OngoingScreen.tsx` | `{ notify: false }` (or rely on default) |
| `src/services/background.ts` | Keep `{ notify: true }` |

Out of scope: DB schema, import flow, badge UI, background interval, push/remote notifications.

## Verification

1. Refresh with many episode increases → zero OS notifications; list/badges update.
2. Background with one updated title → one personal notification.
3. Background with three updated titles → exactly one digest.
4. Overlapping boot + refresh → a single in-flight scan.
