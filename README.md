# AniTube Personal

Private Android helper for [anitube.in.ua](https://anitube.in.ua/): track ongoing titles, get notified when episode counts increase, watch in an in-app WebView, and see simple recommendations from “СХОЖЕ АНІМЕ”.

Not for Play Store. Sideload only.

## Features

- Lists with NEW badge, episode progress and a «Продовжити» (continue watching) view
- Long-press a title (list or history): status, progress, ★, mute notifications, delete
- Add by AniTube URL or site search, picking the list; import your AniTube lists (nickname or profile link)
- Pull-to-refresh + startup update check; best-effort background checks (`expo-background-task`)
- Local notifications on new episodes, and on new episodes in the dub you watch (per-title mute) + AniHub airing reminders
- «Розклад»: airing calendar for the next two weeks (AniHub); its shows are looked up on AniTube by their original
  name, once each (again after 3 days when not found)
- Watch via WebView (site player), with an episode stepper and a player bar: ±10 s, skip the opening, speed that
  stays for every episode, sleep timer, dub and episode picker, full screen with ±10 s, speed and exit on top. Ads are left alone
- New titles open in your usual dub; history shows where you stopped («серія 5 · 12:40»)
- History by day (clock button on the list) + «Для вас» recommendations; hidden ones can be brought back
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

It signs with these repository secrets (Settings → Secrets and variables → Actions). The key must stay the
same, otherwise the next APK will not install over the app. Installs up to 1.2.0 have the debug key; the APK
updates those too, on Android 9+. An EAS keystore can be downloaded with
`npx eas-cli@latest credentials -p android` → production → credentials.json → Download; the values are in
`credentials.json`:

| Secret | Value |
|--------|-------|
| `SIGNING_KEYSTORE_BASE64` | the keystore file, base64-encoded |
| `SIGNING_KEYSTORE_PASSWORD` | `keystorePassword` |
| `SIGNING_KEY_ALIAS` | `keyAlias` |
| `SIGNING_KEY_PASSWORD` | `keyPassword` |

## Catalog + LLM wiki

«Для вас» scores a local copy of AniTube's catalog against your lists. In the app:

- **Акаунт → Оновити каталог** reads the first catalog pages until nothing new turns up (40 pages at most).
- **Експорт wiki** writes the local catalog as Markdown under the app documents dir.

The catalog itself is not in this repository. If you have your own `assets/catalog.jsonl` (git-ignored),
local builds bundle it; without it the app starts with an empty catalog and fills it from the first pages.

## AniTube's terms

AniTube's admins allow this app on these conditions. Keep them when changing the code
(`src/anitube/constants.ts`, checked by `scripts/test-site-terms.ts`):

- **Own User-Agent:** `AniTubePersonal/1.0 (Android; +https://github.com/lobt2000/anitube-personal)`, never a browser's.
  The in-app WebView keeps its real User-Agent and adds this signature.
- **Limits:** at most one request per 2 seconds; background check at most every 30 minutes.
- **No full catalog crawl:** only gradual updates of the first pages.
- **No site data in the repository:** no catalog dump, no generated wiki.

## Notes

- Metadata only is fetched for tracking. The video plays on AniTube's page or, as a trial (the phone icon in the
  player's top bar), on the app's own page with only the player in it (`src/anitube/playerShell.ts`). That page
  embeds the players of Ashdi, Tortuga and Fenix as they are, ads included, under the app's own address; no video
  addresses are extracted. Moon reports to AniTube's page only, so its dubs open there. The episode list still
  comes from AniTube: two requests per title, ahead of the update scan's. It is kept on the phone
  (`src/db/playlists.ts`), so the title opens at once next time and the list is read again behind the video. The
  player's own full-screen button switches the app's full screen there, and the title's list can be changed below.
- The player bar talks to AniTube's players (Ashdi, Tortuga, Moon, Fenix) with the same `postMessage` commands the
  site uses (`src/anitube/playerControls.ts`). If a player changes them, its buttons stop working, not the video.
- Background updates depend on Android battery optimizations — pull-to-refresh is the reliable path.
