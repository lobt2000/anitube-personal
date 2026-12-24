# AniTube Personal

Private Android helper for [anitube.in.ua](https://anitube.in.ua/): track ongoing titles, get notified when episode counts increase, watch in an in-app WebView, and see simple recommendations from “СХОЖЕ АНІМЕ”.

Not for Play Store. Sideload only.

## Features

- Lists with NEW badge, episode progress and a «Продовжити» (continue watching) view
- Long-press a title: status, progress, mute notifications, delete
- Add by AniTube URL or site search; import your AniTube lists (nickname or profile link)
- Pull-to-refresh + startup update check; best-effort background checks (`expo-background-task`)
- Local notifications on new episodes (per-title mute) + AniHub airing reminders
- «Розклад»: airing calendar for the next two weeks (AniHub)
- Watch via WebView (site player), with an episode stepper
- History + «Для вас» recommendations
- Backup / restore of lists, progress and history as JSON (Акаунт)

## Recommendations («Для вас»)

Content-based scoring against your lists (`src/services/recommendationScoring.ts`):

- Genre and dub-team overlap weighted by rarity (IDF): sharing a niche genre/team counts more.
- Anchors weighted by list (Переглядаю > Переглянуто > Заплановано), ★, and how recently you opened them.
- Extra signals: AniTube «Схоже аніме», AniHub similar, MyAnimeList “also liked” (Jikan, cached 7 days; needs the title mapped via AniHub).
- Dropped and hidden titles push similar genres down.
- Your «Дивлюсь / В план / Приховати» choices tune per-signal weights (after ≥5 of each).
- MMR re-ranking keeps the list varied.

## Development

Navigation uses **Expo Router** (`src/app/`). Native modules changed (router, safe-area, background-task,
document-picker, sharing), so an **existing APK / dev build must be rebuilt** — Expo Go won't match.

```bash
npm test             # unit tests (scripts/test-*.ts, plain Node ≥ 23)
npm run typecheck
npm run lint
```

## Run (Expo Go / dev)

```bash
npm install
npm start
```

Then press `a` for Android emulator/device, or scan the QR code with Expo Go.

## Personal APK

Project lives at `C:\at` (short path helps Windows native builds).

```bat
scripts\build-apk.bat
```

Output:
- `android\app\build\outputs\apk\release\app-release.apk`
- `anitube-personal-release.apk` (copy in project root, git-ignored)

Install on your phone (enable install from unknown sources). To share a build, attach the APK to a
GitHub Release rather than committing it.

Or with EAS:

```bash
npx eas-cli build --platform android --profile preview
```

Or with GitHub Actions (no EAS build needed): `.github/workflows/android.yml` builds the APK on every
push to `master`, on pull requests, and on demand (Actions → Android build → Run workflow). Download it
from the run's **Artifacts** (`anitube-personal-release`).

It signs with these repository secrets (Settings → Secrets and variables → Actions). Use the EAS keystore,
otherwise the APK will not install over the existing app. Download it with
`npx eas-cli@latest credentials -p android` → production → credentials.json → Download; the values are in
`credentials.json`:

| Secret | Value |
|--------|-------|
| `SIGNING_KEYSTORE_BASE64` | the keystore file, base64-encoded |
| `SIGNING_KEYSTORE_PASSWORD` | `keystorePassword` |
| `SIGNING_KEY_ALIAS` | `keyAlias` |
| `SIGNING_KEY_PASSWORD` | `keyPassword` |

## Catalog + LLM wiki

Full AniTube listing dump for recommendations (Переглядаю / Переглянуто) and an LLM-readable wiki:

```bash
npm run catalog:crawl          # full /anime/ crawl (~350 pages)
npm run catalog:resume         # resume after interrupt
```

Outputs:
- `data/catalog.jsonl` / `assets/catalog.jsonl` — app import
- `data/wiki/` — Markdown facets (`_index.md`, `by-category/`, `by-translation/`, `by-status/`)

In the app: **Акаунт → Оновити каталог** (incremental page sync) and **Експорт wiki** (writes Markdown under the app documents dir). **Для вас** scores the catalog against watching/completed taste; «Схоже аніме» remains an optional boost.

## Notes

- Metadata only is fetched for tracking; playback stays on AniTube pages.
- Background updates depend on Android battery optimizations — pull-to-refresh is the reliable path.
