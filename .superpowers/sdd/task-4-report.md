# Task 4 Report

## Status

Implemented `src/anihub/map.ts` without modifying `src/db/database.ts`. The first map API call lazily creates the `anihub_map` table and index.

The module exports:

- `ensureAniHubMapSchema`
- `getAniHubMap`
- `resolveAniHubId`
- `runAniHubMapBatch`
- `listMappedByAniHubIds`

Resolution reuses successful mappings, observes the seven-day cooldown for unresolved titles, stores confident matches, and leaves existing data unchanged when AniHub requests fail. Batch mapping skips mapped/cooling-down titles and enriches match hints from catalog metadata.

## Commit

`bffe5b7 feat(anihub): add anihub_map resolve and batch`

## Verification

- PASS: isolated TypeScript check for `src/anihub/map.ts`
- PASS: `npx eslint src/anihub/map.ts`
- PASS: `git diff --check`
- KNOWN BASELINE: full `npx tsc --noEmit` stops at `scripts/test-anihub-match.ts` because Node typings are not configured.
- KNOWN BASELINE: full `npx expo lint` reports unrelated existing errors in `HistoryScreen.tsx`, `OngoingScreen.tsx`, and `services/notifications.ts`, plus existing warnings.

## Concerns

No task-specific concerns. Schema initialization is intentionally lazy, so code that accesses `anihub_map` must enter through the map APIs.
