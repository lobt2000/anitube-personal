# AniHub as supplementary metadata

## Goal

Use [AniHub API](https://api.anihub.in.ua) ([docs](https://dev.anihub.in.ua/api-docs)) as an **optional** metadata helper for matching, posters, and similar titles. AniTube HTML scrape remains the source of truth for episode tracking, pushes, WebView watch, and local catalog crawl.

## Non-goals

- AniHub streaming / playback
- OAuth or API keys
- Replacing `src/anitube` parser or fetch
- Story / UI publication surfaces
- New npm dependencies

## Decisions

| Topic | Choice |
|-------|--------|
| Storage | Separate `anihub_map` table (`anitube_url` → `anihub_id`) |
| When to map | Lazy on enrich need + light background batch over tracked `titles` |
| Confident match | Exact normalized name; if multiple hits, accept only when year and/or type matches catalog/AniTube |
| Enrichment | Optional posters + similar boost only when mapped; else existing AniTube/catalog logic |
| Rate limit | ≤40 req/min, dedicated client chain; 429/503 backoff; never block updater/pushes |

## Architecture

New module `src/anihub/` (parallel to `src/anitube/`), AniTube paths untouched:

| File | Role |
|------|------|
| `client.ts` | `searchAnime`, `getAnime`, `getSimilar`; shared throttle ≤40/min; 429 retry via `Retry-After` / exponential |
| `match.ts` | Name normalization + confident-match rules |
| `map.ts` | `anihub_map` CRUD, lazy resolve, light background batch |

### Schema: `anihub_map`

| Column | Notes |
|--------|--------|
| `anitube_url` | PRIMARY KEY |
| `anihub_id` | NULL when unresolved |
| `matched_name` | Name that matched (if any) |
| `confidence` | `exact` \| `disambiguated` \| NULL |
| `last_attempt_at` | ISO timestamp; cooldown after failed match (~7 days) |
| `updated_at` | ISO timestamp |

Migration: `CREATE TABLE IF NOT EXISTS` from `getDb` / a small ensure helper (same pattern as catalog / `recommendation_hidden`).

## Data flow

### Mapping

1. Input: `anitube_url`, `name`, optional year/type from `catalog`.
2. If row has `anihub_id` → done.
3. If recent failed attempt within cooldown → skip.
4. Else `GET /anime?search=` → `match.ts`:
   - single exact normalized title match (uk / original / english) → save `confidence = exact`
   - multiple candidates → save only if year and/or type uniquely selects one → `disambiguated`
   - otherwise leave `anihub_id` NULL, set `last_attempt_at`

### Triggers

- **Lazy:** before recommendation enrichment when map missing.
- **Background:** small batches over tracked `titles` without `anihub_id`, through the same rate limiter; non-blocking; no effect on episode checks.

### Enrichment (mapped only)

- **Poster:** use AniHub `poster_url` only when AniTube/catalog poster is empty.
- **Similar:** `GET /anime/{id}/similar` may boost `buildRecommendations`; map similar AniHub ids back to AniTube URLs only via existing `anihub_map` or a confident name match against catalog. Unmapped similar items are ignored.
- Always fall back to current AniTube / catalog / `similar_cache` logic.

Episodes, push notifications, and Watch WebView URLs stay AniTube-only.

## Errors and limits

- Client mirrors `anitube/fetch.ts` style: request chain, min gap ~1.5s (≤40/min), retry on 429/503, then quiet failure for that call.
- Network / non-OK / uncertain match → AniTube fallback; do not clear a good mapping on transient errors.
- AniHub work must not serialize or delay `updater` / notifications / catalog crawl.

## Files (expected touch set)

| File | Change |
|------|--------|
| `src/anihub/client.ts` | New thin HTTP client |
| `src/anihub/match.ts` | Matching helpers |
| `src/anihub/map.ts` | Map table + resolve/batch |
| `src/db/database.ts` | Ensure `anihub_map` schema |
| `src/db/types.ts` | Map row / confidence types |
| `src/services/recommendations.ts` | Optional AniHub enrich + lazy resolve |

Out of scope for this change: `anitube/fetch.ts`, `updater.ts`, `notifications.ts`, Watch WebView, crawl scripts.

## Verification

1. `npx tsc --noEmit` (or `bunx` if lockfile present) and `npx expo lint` / `bunx expo lint` clean.
2. Known title maps → row in `anihub_map` with `anihub_id`.
3. Ambiguous / no match → no false id; recommendations unchanged vs baseline.
4. Ongoings, new-episode pushes, WebView watch, catalog crawl still work without AniHub.
