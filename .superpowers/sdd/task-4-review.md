# Task 4 Review: `anihub_map` Schema + Resolve/Batch

## Verdicts

- **Spec: ✅**
- **Quality: Approved**

## Findings

No blocking findings.

## Spec review

- The diff adds only `src/anihub/map.ts`; `src/db/database.ts` remains unchanged, following the brief's preferred cycle-free path.
- `ensureAniHubMapSchema` lazily creates the separate `anihub_map` table and AniHub ID index.
- All five required APIs are exported with the prescribed signatures.
- `resolveAniHubId` reuses successful mappings, skips recent unresolved rows for the configured seven-day cooldown, searches through `searchAnime`, and persists only results returned by `pickConfidentMatch`.
- Unmatched searches record a null mapping and attempt timestamp; AniHub/search failures are caught and do not alter existing mapping data.
- `runAniHubMapBatch` uses the configured default batch limit, skips mapped and cooling-down titles, and supplies catalog year/type hints for conservative disambiguation.
- `listMappedByAniHubIds` performs a parameterized lookup and returns the required `anihub_id → anitube_url` map.
- No dependencies or updater integration were changed. AniHub remains isolated from the updater path.

## Quality review

The implementation is focused, readable, and closely follows the prescribed Task 4 algorithm. SQL values are parameterized, schema initialization is idempotent, cooldown parsing safely retries malformed timestamps, and optional AniHub failures degrade to `null` without affecting AniTube behavior.

No task-specific test was required by the brief. The new module passes targeted ESLint, and the diff passes whitespace validation. Repository-wide checks remain non-zero only for diagnostics present outside this Task 4 diff.

## Verification

- `git diff --name-only 0668cf9b178f5659debd6437eeafcb1cf1c83060..bffe5b7`: only `src/anihub/map.ts`.
- `git diff --check 0668cf9b178f5659debd6437eeafcb1cf1c83060..bffe5b7`: passed.
- `npx eslint src/anihub/map.ts`: passed.
- `npx tsc --noEmit`: blocked by the pre-existing `scripts/test-anihub-match.ts` missing Node type declarations; no diagnostic references Task 4.
- `npx expo lint`: blocked by three pre-existing errors and six warnings; no diagnostic references Task 4.
