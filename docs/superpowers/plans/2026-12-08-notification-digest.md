# Notification Digest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop OS notification spam on refresh/boot by sending at most one hybrid digest, and only from background fetch.

**Architecture:** Extract pure notification copy into `notificationContent.ts`. `notifyUpdates` schedules one local notification. `checkAllTitlesForUpdates` defaults to silent, coalesces concurrent scans, and notifies once after the scan when any joined caller requested `notify: true`.

**Tech Stack:** Expo SDK 58, `expo-notifications`, TypeScript, existing SQLite `titles` table (no schema change).

## Global Constraints

- OS notifications only when background (or any coalesced caller) passes `notify: true`
- Cold start and pull-to-refresh must be silent (`notify: false`)
- Hybrid: 1 update → personal copy; 2+ → one digest
- `last_notified_episodes` still advanced on `increased` inside `applyEpisodeUpdate` (silent absorb)
- Android channel id is `updates`
- Do not add a test framework dependency; pure helpers verified via `npx --yes tsx` assert scripts
- Prefer `npx` (no `bun.lock` in this repo)

## File map

| File | Responsibility |
|------|----------------|
| `src/services/notificationContent.ts` | Pure copy builder (no Expo imports) |
| `src/services/notifications.ts` | Permissions, channel, `notifyUpdates` |
| `src/services/updater.ts` | Scan, coalesce mutex, post-scan notify |
| `App.tsx` | Boot silent scan |
| `src/screens/OngoingScreen.tsx` | Refresh silent scan |
| `src/services/background.ts` | Keep `notify: true` |
| `scripts/test-notification-content.ts` | Asserts for `buildUpdateNotificationContent` (run with `npx --yes tsx`) |

---

### Task 1: Pure notification content helper

**Files:**
- Create: `src/services/notificationContent.ts`
- Create: `scripts/test-notification-content.ts`
- Test: run via `npx --yes tsx scripts/test-notification-content.ts`

**Interfaces:**
- Consumes: nothing from later tasks
- Produces:
  - `export type UpdateNotice = { name: string; episodesCurrent: number }`
  - `export function buildUpdateNotificationContent(updates: UpdateNotice[]): { title: string; body: string; data: { count: number; names: string[] } } | null`

- [ ] **Step 1: Write the failing test**

Create `scripts/test-notification-content.ts`:

```ts
import assert from 'node:assert/strict';
import { buildUpdateNotificationContent } from '../src/services/notificationContent';

assert.equal(buildUpdateNotificationContent([]), null);

const one = buildUpdateNotificationContent([{ name: 'Naruto', episodesCurrent: 12 }]);
assert.deepEqual(one, {
  title: 'Нова серія на AniTube',
  body: 'Naruto: зараз 12',
  data: { count: 1, names: ['Naruto'] },
});

const many = buildUpdateNotificationContent([
  { name: 'A', episodesCurrent: 2 },
  { name: 'B', episodesCurrent: 3 },
  { name: 'C', episodesCurrent: 4 },
  { name: 'D', episodesCurrent: 5 },
]);
assert.equal(many?.title, 'Нові серії на AniTube');
assert.equal(many?.body, '4 тайтли оновлено · A, B, C…');
assert.deepEqual(many?.data, { count: 4, names: ['A', 'B', 'C', 'D'] });

const two = buildUpdateNotificationContent([
  { name: 'A', episodesCurrent: 1 },
  { name: 'B', episodesCurrent: 2 },
]);
assert.equal(two?.body, '2 тайтли оновлено · A, B');

console.log('notificationContent tests passed');
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --yes tsx scripts/test-notification-content.ts`  
Expected: FAIL — cannot resolve `../src/services/notificationContent`

- [ ] **Step 3: Write minimal implementation**

Create `src/services/notificationContent.ts`:

```ts
export type UpdateNotice = {
  name: string;
  episodesCurrent: number;
};

function titlesWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'тайтл';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'тайтли';
  return 'тайтлів';
}

export function buildUpdateNotificationContent(
  updates: UpdateNotice[],
): { title: string; body: string; data: { count: number; names: string[] } } | null {
  if (updates.length === 0) return null;

  const names = updates.map((u) => u.name);

  if (updates.length === 1) {
    const only = updates[0];
    return {
      title: 'Нова серія на AniTube',
      body: `${only.name}: зараз ${only.episodesCurrent}`,
      data: { count: 1, names },
    };
  }

  const preview = names.slice(0, 3).join(', ');
  const ellipsis = names.length > 3 ? '…' : '';
  const body = `${updates.length} ${titlesWord(updates.length)} оновлено · ${preview}${ellipsis}`;

  return {
    title: 'Нові серії на AniTube',
    body,
    data: { count: updates.length, names },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx --yes tsx scripts/test-notification-content.ts`  
Expected: `notificationContent tests passed`

- [ ] **Step 5: Commit**

```bash
git add src/services/notificationContent.ts scripts/test-notification-content.ts
git commit -m "Add pure hybrid notification content builder."
```

---

### Task 2: `notifyUpdates` in notifications service

**Files:**
- Modify: `src/services/notifications.ts`
- Keep: `configureAndroidChannel`, `ensureNotificationPermissions`, handler

**Interfaces:**
- Consumes: `UpdateNotice`, `buildUpdateNotificationContent` from `./notificationContent`
- Produces: `export async function notifyUpdates(updates: UpdateNotice[]): Promise<void>`
- Remove (or stop exporting) `notifyNewEpisodes` after updater no longer imports it — delete in this task once unused, or leave unused until Task 3 then delete; prefer delete here and fix updater import in Task 3 together. For this task: add `notifyUpdates`, keep `notifyNewEpisodes` temporarily to avoid broken compile mid-plan.

- [ ] **Step 1: Implement `notifyUpdates`**

In `src/services/notifications.ts`, add:

```ts
import {
  buildUpdateNotificationContent,
  type UpdateNotice,
} from './notificationContent';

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
```

Keep existing `notifyNewEpisodes` until Task 3 removes its only caller.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`  
Expected: PASS (or only pre-existing unrelated errors — new code must be clean)

- [ ] **Step 3: Commit**

```bash
git add src/services/notifications.ts
git commit -m "Add notifyUpdates hybrid local notification."
```

---

### Task 3: Updater — silent default, post-scan notify, coalesce

**Files:**
- Modify: `src/services/updater.ts`

**Interfaces:**
- Consumes: `notifyUpdates` from `./notifications` (replace `notifyNewEpisodes`)
- Produces: `checkAllTitlesForUpdates(options?: { notify?: boolean; concurrency?: number }): Promise<UpdateResult>` with default `notify: false`, coalesce semantics below

**Coalesce rules (exact):**
- Module-level `inFlight: Promise<UpdateResult> | null` and `wantNotify: boolean`
- On each call: `wantNotify = wantNotify || (options?.notify ?? false)`
- If `inFlight` is set, return that promise (do not start a second scan)
- Otherwise start one scan; after workers finish, if `wantNotify && result.updated.length > 0` call `await notifyUpdates(result.updated.map(...))`
- In `finally`: `inFlight = null; wantNotify = false`
- Do **not** call notify inside the per-title worker

- [ ] **Step 1: Rewrite `checkAllTitlesForUpdates`**

Replace the notify-inside-worker pattern and default. Full function shape:

```ts
import { notifyUpdates } from './notifications';

let inFlight: Promise<UpdateResult> | null = null;
let wantNotify = false;

export async function checkAllTitlesForUpdates(options?: {
  notify?: boolean;
  concurrency?: number;
}): Promise<UpdateResult> {
  wantNotify = wantNotify || (options?.notify ?? false);
  if (inFlight) return inFlight;

  const concurrency = options?.concurrency ?? 1;

  inFlight = (async () => {
    try {
      const all = await listTitles('all');
      const titles = all.filter((t) =>
        ['watching', 'planned', 'ongoing', 'on_hold'].includes(t.status),
      );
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

      return result;
    } finally {
      inFlight = null;
      wantNotify = false;
    }
  })();

  return inFlight;
}
```

Remove the `notifyNewEpisodes` import.

- [ ] **Step 2: Delete dead `notifyNewEpisodes`**

In `src/services/notifications.ts`, delete `notifyNewEpisodes` entirely (only caller was updater).

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`  
Expected: PASS for these modules (no references to `notifyNewEpisodes`)

- [ ] **Step 4: Re-run content tests**

Run: `npx --yes tsx scripts/test-notification-content.ts`  
Expected: `notificationContent tests passed`

- [ ] **Step 5: Commit**

```bash
git add src/services/updater.ts src/services/notifications.ts
git commit -m "Silence default update scans and digest notify once."
```

---

### Task 4: Wire silent boot and refresh

**Files:**
- Modify: `App.tsx` (line with `checkAllTitlesForUpdates({ notify: true })`)
- Modify: `src/screens/OngoingScreen.tsx` (`onRefresh` notify flag)
- Verify: `src/services/background.ts` still uses `{ notify: true, concurrency: 1 }`

**Interfaces:**
- Consumes: updated `checkAllTitlesForUpdates` default/`notify` flag
- Produces: boot + refresh silent; BG still requests notify

- [ ] **Step 1: Silent boot**

In `App.tsx`, change:

```ts
void checkAllTitlesForUpdates({ notify: false }).catch(() => undefined);
```

(or `checkAllTitlesForUpdates()` since default is false)

- [ ] **Step 2: Silent refresh**

In `src/screens/OngoingScreen.tsx` `onRefresh`, change:

```ts
const result = await checkAllTitlesForUpdates({ notify: false });
```

Keep the existing `setStatusText` / `setErrors` UX for in-app feedback.

- [ ] **Step 3: Confirm background still notifies**

Open `src/services/background.ts` and ensure the task still calls:

```ts
const result = await checkAllTitlesForUpdates({ notify: true, concurrency: 1 });
```

Do not change interval or registration.

- [ ] **Step 4: Lint + typecheck**

Run:

```bash
npx tsc --noEmit
npx expo lint
```

Expected: no new errors in touched files.

- [ ] **Step 5: Commit**

```bash
git add App.tsx src/screens/OngoingScreen.tsx
git commit -m "Use silent update checks on boot and refresh."
```

---

### Task 5: Manual verification checklist

**Files:** none (verification only)

- [ ] **Step 1: Content unit tests**

Run: `npx --yes tsx scripts/test-notification-content.ts`  
Expected: pass

- [ ] **Step 2: Manual / mental checklist against spec**

1. Refresh with many episode increases → **zero** OS notifications; status text + `has_unread` still update  
2. Background with **one** updated title → one personal notification (`Нова серія…`)  
3. Background with **three** updated titles → **exactly one** digest  
4. Overlapping boot + refresh → single in-flight scan (second awaits first)  
5. Android notification uses channel `updates`

- [ ] **Step 3: Final commit only if verification fixes were needed**

If no code changes, skip commit.

---

## Spec coverage (self-review)

| Spec requirement | Task |
|------------------|------|
| BG-only OS notifications | Task 4 + Task 3 default false |
| Hybrid 1 vs 2+ digest | Task 1–2 |
| Silent cold start | Task 4 |
| Silent pull-to-refresh | Task 4 |
| Absorb via `last_notified_episodes` on increase | unchanged DB path; Task 3 still uses `applyEpisodeUpdate` |
| In-app badge unchanged | no UI badge edits |
| Coalesce + OR notify flags | Task 3 |
| `channelId: 'updates'` | Task 2 |
| Files listed in spec | Tasks 1–4 |
| Verification cases | Task 5 |
