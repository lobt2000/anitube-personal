# UX batch 1: onboarding, navigation, list comfort, one rebuild

## Intent

AniTube Personal is installed as an APK by the owner and by friends, most of whom already have AniTube accounts with lists. Today a new user lands on an empty list with six tabs and has to find the import inside the Account tab. Day-to-day list use needs too many taps (long-press → sheet → stepper for +1 episode).

Batch 1 makes the first five minutes and the daily loop feel good, and ships every new native dependency in a **single APK rebuild**, including over-the-air (OTA) updates so later batches (details screen, light theme, catalog search, stats, …) reach friends without reinstalling.

This is batch 1 of a larger roadmap; the order of later batches is: 2 light theme + title details screen, 3 offline catalog search (replaces Add), 4 stats, 5 notification settings + auto backups, 6 player improvements, 7 Android widget (optional).

## Goals

1. First-run welcome flow, with **import from AniTube as the main path**.
2. Four tabs instead of six.
3. List screen: "checked N min ago", sort menu, swipe actions.
4. Haptic feedback, undo instead of a confirm dialog on removal.
5. Consistent vector icons, accessibility labels, skeleton placeholders instead of spinners.
6. One rebuild that adds all native deps for this batch plus `expo-updates`.

## Non-goals

- Light theme, title details screen, catalog search, stats (later batches).
- Changing how import scrapes AniTube (the WebView scraping logic stays as-is).
- Changing update-check / notification policy (see `2026-12-08-notification-digest-design.md`).

## Anti-goals

- Existing users (owner + friends with data) must **not** see the welcome flow after updating, and must not lose data.
- No second reinstall required for anything in this batch.
- Swipes must not fight the horizontal filter chips or the vertical scroll / pull-to-refresh.

## Constraints

- Expo SDK 58 (`expo ~58.1.5`), RN 0.88, Expo Router, CNG (no hand-edited `android/`). Verify every Expo API against `https://docs.expo.dev/versions/v58.0.0/` before use (AGENTS.md).
- Install deps with `npx expo install` (project uses npm: `package-lock.json`).
- **The APK is built with EAS Build** (owner confirmed): `npx eas-cli@latest build -p android --profile production`. The friends' installed APK was built by EAS, so building with the same EAS-managed keystore lets the new APK install over the old one with data kept. Do **not** use `scripts/build-apk.bat` for this release (a different signing key would force an uninstall and lose data). `app.json` (uncommitted) has `extra.eas.projectId` + `owner`.
- UI copy is Ukrainian, matching the existing app.
- Run `npx expo lint` and `npx tsc --noEmit` before done; existing tests via `npm test`.

## Approaches (decided)

| | Option | Trade-off |
|---|---|---|
| **A (picked)** | One batch, one rebuild: gesture-handler + reanimated + expo-haptics + expo-updates all at once | Friends reinstall once; afterwards JS-only batches arrive OTA. Bigger first release to test. |
| B | Ship JS-only parts first, native parts in a second APK | Faster first delivery, but two reinstalls and batch 1 can't arrive OTA. |
| C | No swipes; visible "+1" button on cards | Fewer native deps, more discoverable; loses the fastest interaction, still needs one rebuild. |

Owner picked **A**: one reinstall, and it unlocks OTA for later batches.

## Design

### 1. New dependencies (one rebuild)

- `react-native-gesture-handler`, `react-native-reanimated` (swipeable list rows; check SDK 58 docs for whether `react-native-worklets` / a babel plugin is required).
- `expo-haptics`.
- `expo-updates` configured for EAS Update: `updates.url` from the project ID, `runtimeVersion` policy `appVersion` (bump `version` in `app.json` whenever a later batch adds native code, so incompatible OTA bundles are never delivered to old APKs). Check on cold start (default `checkAutomatically: ON_LOAD`), applied on next launch. Channel: `production` (add `"channel": "production"` to the `eas.json` production profile; EAS Build embeds it).
- `@expo/vector-icons` (Ionicons) — JS only, already shipped with Expo.
- Commit the pending `app.json` EAS changes as part of this work.

### 2. Tabs: 6 → 4

Tabs: **Список · Для вас · Розклад · Акаунт** with Ionicons (`list`, `sparkles`, `calendar`, `person-circle`; outline variant when inactive).

- **Add** becomes a route outside tabs: `src/app/add.tsx` (stack screen, presented as a modal), reached by a `+` header button on the List tab. `AddScreen` itself is unchanged.
- **History** becomes `src/app/history.tsx` (stack screen), reached from an "Історія переглядів" row in Account.
- Delete `src/app/(tabs)/add.tsx` and `src/app/(tabs)/history.tsx`.

### 3. First-run welcome flow

Route: `src/app/welcome.tsx` (stack screen, no header, gestures disabled).

**When it shows:** on boot, in `src/app/_layout.tsx`, after DB init: if setting `onboarding_done` is not `'1'` **and** the user has zero titles → `router.replace('/welcome')`. If they have titles but no flag, set the flag silently (existing users never see it).

**Move notification permission:** remove `ensureNotificationPermissions()` from boot; the welcome flow asks for it. For users who already have the flag, boot calls it only if permission status is `undetermined` (so existing behaviour is preserved for upgraders).

**Step 1 — Import (main path):**

```
  Вітаємо в AniTube Personal
  Відстежуйте нові серії зі своїх списків AniTube.

  [ нік або посилання на профіль         ]
  [        Імпортувати мої списки        ]   ← primary
  Списки приватні? Увійти на AniTube        ← secondary text link
  Немає акаунта? Почати з нуля →            ← tertiary text link
```

- Import progress shows inline (current list, page, count imported) with the same status text as Account.
- On finish: "Імпортовано N тайтлів" → step 2.
- If import finishes with 0 titles: offer "Увійти на AniTube" (lists may be private) and "Почати з нуля".
- "Почати з нуля" → step 2, then lands on the List with the Add modal open.

**Step 2 — Notifications:** "Сповіщати про нові серії?" → [Дозволити] (system prompt) / [Не зараз]. Then set `onboarding_done = '1'` and `router.replace('/')`.

**Reuse, don't duplicate:** the import scraping (hidden WebView, job queue, `onMessage` parsing, login detection) currently lives inside `AccountScreen.tsx`. Extract it into `src/components/ListImporter.tsx` (renders the WebView) + `src/hooks/useListImport.ts` (state: `phase`, `statusText`, `imported`, `start(username)`, `startLogin()`), used by both Account and Welcome. Behaviour of Account import must stay identical.

### 4. List screen (`OngoingScreen`)

- **"Checked N min ago":** small muted line under the search box: "Перевірено 12 хв тому" ("щойно" under 1 min; hidden if never). *Builder call:* `last_checked_at` is also written by import/add, so it is not used. Instead `checkAllTitlesForUpdates` stores setting `last_update_check_at` (ISO) when a full check finishes, foreground or background. Updates on focus and after refresh. Pull-to-refresh already exists — keep it.
- **Sort menu:** a header icon (`swap-vertical`) opens a small sheet with: Нові серії спершу (default, current order) · Нещодавно оновлені · За назвою · Нещодавно додані. *Builder call:* "Нещодавно оновлені" means "got a new episode most recently". Add a nullable `titles.last_episode_at` column (migration), set in `applyEpisodeUpdate` when the episode count increases. Existing rows stay NULL and sort after dated rows, ordered by `created_at DESC`. Backups don't carry it (it rebuilds itself). Persist in setting `list_sort`. Sorting is done in SQL in `listTitles` / `listContinueWatching` via a `sort` parameter. The "Продовжити" filter keeps its own ordering unless the user picked a non-default sort.
- **Swipe actions** (`ReanimatedSwipeable` from gesture-handler):
  - **Swipe right → +1 episode** (`setWatchedEpisode(id, watched + 1)`, capped at `episodes_current`). Shows "+1" with the accent colour. Haptic: light impact. Row updates in place.
  - **Swipe left → mark as read** (`markTitleSeen`, clears NEW). Only enabled when `has_unread`. Haptic: light impact.
  - Full-swipe triggers the action; partial swipe snaps back. No buttons revealed.
  - Long-press still opens `TitleActionsSheet`; tap still opens the player.
- **Empty states:** replace the one-line texts with an icon + title + one action button:
  - Empty "Переглядаю" with zero titles overall → "Ще нічого немає" + [Імпортувати з AniTube] (→ Account) + [Додати тайтл] (→ Add).
  - Empty filter but other lists have titles → current wording, no buttons.
  - History empty → icon + current text.

### 5. Haptics and undo

- Haptics (`expo-haptics`): light impact on +1 / −1 episode (stepper and swipe), selection feedback on status change and filter chip change, success notification at end of import. Thin wrapper `src/services/haptics.ts` so calls are one-liners and failures are swallowed.
- **Undo on removal:** "Видалити зі списків" no longer shows `Alert.alert`. Instead the row disappears immediately and a toast "«Name» видалено · Скасувати" shows for 5 s. The actual `deleteTitle` runs when the toast expires (or the screen blurs / app backgrounds). "Скасувати" just puts the row back — no DB restore needed. Toast component: `src/components/UndoToast.tsx`, rendered by the List screen, above the tab bar.

### 6. Accessibility and skeletons

- `accessibilityLabel` + `accessibilityRole="button"` on every icon-only control: stepper −/+, header `+` and sort buttons, swipe actions (exposed via `accessibilityActions` on the row: "+1 серія", "Позначити переглянутим"), tab icons (labels already present).
- Don't cap font scaling; check that `TitleCard` and chips wrap rather than clip at large font sizes.
- **Skeletons:** `src/components/SkeletonCard.tsx` (poster block + two text bars, gentle opacity pulse via reanimated). Replace the full-screen `ActivityIndicator` on List, For You and Schedule with 6 skeleton rows. Keep small inline spinners on buttons (Add, Account import) as-is.

## Left to the builder

- Exact icon names, spacing, toast animation, skeleton pulse timing.
- File layout inside `src/components` / `src/hooks`, as long as nothing non-route goes into `src/app/`.
- Whether sort lives in a new sheet component or extends `TitleActionsSheet`'s sheet primitive.
- Unit tests for pure pieces (sort SQL builder, "checked N ago" formatter, onboarding gate decision) in the existing `scripts/test-*.ts` style.

## Verification

- `npx expo lint`, `npx tsc --noEmit`, `npm test` pass.
- Fresh install (clear app data): welcome shows → import by nickname works → notifications prompt → List populated.
- Upgrade install over an existing APK with data: no welcome, data intact, tabs are 4.
- Release APK built with EAS (`production` profile) installs over the currently installed APK without uninstalling; publish a trivial JS change with `eas update --channel production` and confirm the installed APK picks it up on second launch.
