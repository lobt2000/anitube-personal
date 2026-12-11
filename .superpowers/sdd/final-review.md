# AniHub supplementary metadata — final re-review

Reviewed `45c2bfe101b59f0c18fab9ffc2da612d487dece7..5c49544812c824aec22f07fabcfe8d850ed98d1c` against the design spec, prior review, fix report, and current implementation. This re-review focused on the two prior Important findings.

## Verdict

No Critical or Important findings remain.

### Important #1 — resolved: cache invalidation after mapping

`ForYouScreen` still starts `runAniHubMapBatch` only after cached recommendations have been shown or newly built recommendations have been persisted, so the background work does not delay first paint. When the batch reports one or more new mappings, it now calls `invalidateRecommendationsCache`, which clears the stored recommendation payload.

On the next normal visit, `loadCachedRecommendations` returns no usable cache and `buildRecommendations` runs again, consuming the newly created mappings. This reconnects the background mapping path to AniHub enrichment without putting AniHub search on the recommendation hot path.

Relevant locations:
- `src/screens/ForYouScreen.tsx:111-120`
- `src/services/recommendations.ts:676-678`

### Important #2 — resolved: canonical type disambiguation

`normalizeType` now canonicalizes both the AniTube hint and AniHub candidate type into the same domain:
- `ТБ`, `TB`, `tv` → `tv`
- `Повнометражне`, `movie` → `movie`
- `Короткометражне` → `movie` as the documented fallback
- `ТБ-спешл`, `special` → `special`
- `OVA` and `ONA` continue to match through lowercase normalization

The matching regression script now proves that an AniTube `ТБ` hint uniquely selects an AniHub `tv` candidate from otherwise ambiguous exact-title matches.

Relevant locations:
- `src/anihub/match.ts:26-46`
- `scripts/test-anihub-match.ts:53-77`

## Remaining minor note

- `tsconfig.json` still excludes the entire `scripts` directory. This is maintainability debt rather than a blocker for the AniHub feature.
- Targeted lint still reports the previously documented `persistAndShow` hook-dependency warning in `ForYouScreen`; it is not introduced by the Important fixes.

## Verification

- `npx --yes tsx scripts/test-anihub-match.ts` — passed.
- `npx tsc --noEmit` — passed.
- Targeted ESLint for `src/anihub/match.ts`, `src/screens/ForYouScreen.tsx`, and `src/services/recommendations.ts` — 0 errors, 1 previously documented warning.
- `git diff --check 45c2bfe101b59f0c18fab9ffc2da612d487dece7..5c49544` — passed.
- `npx expo lint` — still exits 1 with the same repository-level three errors and six warnings documented in the prior review; no new error is attributable to these fixes.

## Merge readiness

**Merge-ready for the AniHub metadata change.** Important #1 and #2 are resolved, no new blocking regression was found, and the remaining lint failures/minor notes are pre-existing or non-blocking.
