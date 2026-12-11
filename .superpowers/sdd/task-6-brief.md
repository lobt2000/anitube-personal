### Task 6: Final verification

**Files:** none new

- [ ] **Step 1: Full typecheck**

Run: `npx tsc --noEmit`  
Expected: exit 0

- [ ] **Step 2: Lint**

Run: `npx expo lint`  
Expected: exit 0 (or only pre-existing issues unrelated to `src/anihub/**`)

- [ ] **Step 3: Match script**

Run: `npx --yes tsx scripts/test-anihub-match.ts`  
Expected: `anihub match tests passed`

- [ ] **Step 4: Smoke checklist (manual / note in PR)**

- AniTube updater / ongoing refresh still works without AniHub
- WebView watch unchanged
- Catalog crawl scripts untouched
- With network: known title eventually gets `anihub_map.anihub_id` after ForYou open or `buildRecommendations`
- Without match / offline: recommendations still return from catalog path

---

## Spec coverage self-check

| Spec item | Task |
|-----------|------|
| Thin client search/get/similar + ≤40/min + 429 | Task 3 |
| Mapping experiment + `anihub_id` | Task 4 |
| Confident match exact / disambiguated | Task 2 |
| Optional enrich recs / posters / similar + fallback | Task 5 (similar + poster from similar list item; no replace) |
| Lazy + background batch | Task 4 `resolve` + Task 5 ForYou `runAniHubMapBatch` |
| Do not break ongoing/push/WebView/crawl | Tasks avoid those files |
| typecheck + lint, no new deps | Task 6 |

## Placeholder / consistency review

- Types `AniHubListItem` / `AniHubMapRow` / `AniHubMatchConfidence` consistent across tasks
- `resolveAniHubId` / `runAniHubMapBatch` / `listMappedByAniHubIds` names stable
- No `database.ts` import of `map.ts` (avoids cycle) — schema on first map use
- Commits optional per user git rule
