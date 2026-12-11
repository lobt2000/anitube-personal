# Review package Task 5 (final)
## Commits
0a9be36 fix(anihub): bound AniHub enrich latency in recommendations
35ae18b fix(anihub): keep AniHub out of hot recommendation path
1c5fcc8 feat(anihub): enrich recommendations when mapped

## Stat
 .superpowers/sdd/task-5-report.md |  50 +++++++++++++++++
 src/screens/ForYouScreen.tsx      |  14 ++++-
 src/services/recommendations.ts   | 115 ++++++++++++++++++++++++++++++++++++++
 3 files changed, 177 insertions(+), 2 deletions(-)

## Diff
diff --git a/.superpowers/sdd/task-5-report.md b/.superpowers/sdd/task-5-report.md
new file mode 100644
index 0000000..370b164
--- /dev/null
+++ b/.superpowers/sdd/task-5-report.md
@@ -0,0 +1,50 @@
+# Task 5 report
+
+Status: Complete
+
+Commit: `1c5fcc8 feat(anihub): enrich recommendations when mapped`
+
+Changes:
+- Added optional AniHub similar boosts for up to five watching/completed anchors.
+- Reused mapped AniTube URLs only, preserving tracked/hidden filtering and existing AniTube recommendations.
+- Synthesized missing catalog entries from AniHub similar-list metadata, including the available poster.
+- Started the AniHub mapping batch once per For You screen mount without awaiting it.
+
+Verification:
+- `npx --yes tsx scripts/test-anihub-match.ts` — passed.
+- `npx tsc --noEmit` — expected existing `scripts/test-anihub-match.ts` `node:assert/strict` type error.
+- `npx expo lint` — existing unrelated errors in `HistoryScreen.tsx`, `OngoingScreen.tsx`, and `notifications.ts`; no new touched-file errors.
+- `npx eslint src/services/recommendations.ts src/screens/ForYouScreen.tsx` — no errors; one pre-existing `ForYouScreen.tsx` exhaustive-deps warning.
+- `git diff --check` — passed.
+
+Concerns:
+- AniHub enrichment is intentionally best-effort; API or mapping failures leave the AniTube path unchanged.
+- The background map batch can benefit subsequent rebuilds but is not awaited by the current UI load.
+
+## Important finding fix (option B)
+
+Changes:
+- `buildRecommendations` now reads only existing mappings with `getAniHubMap`; it no longer searches AniHub through `resolveAniHubId` on the recommendation hot path.
+- Mapped watching/completed anchors still fetch AniHub similars and boost locally mapped recommendations as before.
+- `ForYouScreen` now starts the once-per-mount mapping batch only after cached recommendations are loaded or newly built recommendations are persisted and shown.
+
+Verification:
+- `npx --yes tsx scripts/test-anihub-match.ts` — passed.
+- `npx eslint src/services/recommendations.ts src/screens/ForYouScreen.tsx` — passed with no errors and the pre-existing `persistAndShow` exhaustive-deps warning.
+- `git diff --check` — passed.
+- `npx tsc --noEmit` — existing `scripts/test-anihub-match.ts` `node:assert/strict` type error.
+- `npx expo lint` — existing unrelated errors in `HistoryScreen.tsx`, `OngoingScreen.tsx`, and `notifications.ts`; no touched-file errors.
+
+## P1 latency bound
+
+Changes:
+- Added a 2.5-second total deadline for optional AniHub recommendation enrichment.
+- Bounded mapping, `getSimilar`, and mapped-result lookups by the remaining budget.
+- Stops remaining AniHub work on timeout while preserving already-scored AniTube/catalog recommendations and completed boosts.
+
+Verification:
+- `npx --yes tsx scripts/test-anihub-match.ts` — passed.
+- `npx eslint src/services/recommendations.ts` — passed.
+- `git diff --check` — passed.
+- `npx tsc --noEmit` — existing `scripts/test-anihub-match.ts` `node:assert/strict` type error.
+- `npx expo lint` — existing unrelated errors in `HistoryScreen.tsx`, `OngoingScreen.tsx`, and `notifications.ts`; no touched-file errors.
diff --git a/src/screens/ForYouScreen.tsx b/src/screens/ForYouScreen.tsx
index f1a71cd..2c3c379 100644
--- a/src/screens/ForYouScreen.tsx
+++ b/src/screens/ForYouScreen.tsx
@@ -1,21 +1,22 @@
-import { useCallback, useEffect, useMemo, useState } from 'react';
+import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
 import {
   ActivityIndicator,
   Alert,
   FlatList,
   Pressable,
   ScrollView,
   StyleSheet,
   Text,
   View,
 } from 'react-native';
+import { runAniHubMapBatch } from '../anihub/map';
 import { TitleCard } from '../components/TitleCard';
 import { hideRecommendation } from '../db/database';
 import { useAppNav } from '../navigation/AppShell';
 import { ensureBundledCatalogImported } from '../services/catalogBootstrap';
 import { syncCatalogIncremental } from '../services/catalogSync';
 import {
   buildRecommendations,
   countHistorySources,
   enrichFromWatchHistory,
   loadCachedRecommendations,
@@ -65,20 +66,21 @@ function formatBuiltAt(iso: string): string {
       hour: '2-digit',
       minute: '2-digit',
     });
   } catch {
     return iso;
   }
 }
 
 export function ForYouScreen() {
   const { openWatch } = useAppNav();
+  const aniHubBatchStarted = useRef(false);
   const [items, setItems] = useState<Recommendation[]>([]);
   const [loading, setLoading] = useState(true);
   const [enriching, setEnriching] = useState(false);
   const [busyUrl, setBusyUrl] = useState<string | null>(null);
   const [info, setInfo] = useState<string | null>(null);
   const [coldStart, setColdStart] = useState(false);
   const [fromCache, setFromCache] = useState(false);
   const [completionFilter, setCompletionFilter] = useState<CompletionFilter>('all');
   const [genreFilter, setGenreFilter] = useState<string | null>(null);
   const [typeFilter, setTypeFilter] = useState<string | null>(null);
@@ -99,36 +101,43 @@ export function ForYouScreen() {
   };
 
   const persistAndShow = async (recs: Recommendation[]) => {
     setItems(recs);
     setFromCache(false);
     const stats = await countHistorySources();
     await saveRecommendationsCache(recs, recommendationsFingerprint(stats));
     applyStatsBanner(stats, recs.length);
   };
 
+  const startAniHubBatch = useCallback(() => {
+    if (aniHubBatchStarted.current) return;
+    aniHubBatchStarted.current = true;
+    void runAniHubMapBatch().catch(() => undefined);
+  }, []);
+
   const load = useCallback(async (forceRebuild: boolean) => {
     setLoading(true);
     try {
       const boot = await ensureBundledCatalogImported();
       if (boot.imported) setInfo(boot.reason);
 
       const stats = await countHistorySources();
       const fingerprint = recommendationsFingerprint(stats);
       applyStatsBanner(stats, 0);
 
       if (!forceRebuild) {
         const cached = await loadCachedRecommendations();
         if (cached && cached.fingerprint === fingerprint && cached.items.length > 0) {
           setItems(cached.items);
           setFromCache(true);
           applyStatsBanner(stats, cached.items.length, cached.builtAt);
+          startAniHubBatch();
           return;
         }
       }
 
       if (stats.catalog === 0 && (stats.watching > 0 || stats.completed > 0 || stats.planned > 0)) {
         setEnriching(true);
         setInfo('Каталог порожній — підтягую перші сторінки AniTube…');
         await syncCatalogIncremental({
           maxPages: 8,
           onProgress: (p) => setInfo(p.message),
@@ -148,25 +157,26 @@ export function ForYouScreen() {
           maxCompleted: 25,
           onProgress: (done, total, name) => {
             setInfo(`Схоже (бонус): ${done}/${total} · ${name}`);
           },
         });
         setEnriching(false);
         recs = await buildRecommendations();
       }
 
       await persistAndShow(recs);
+      startAniHubBatch();
     } finally {
       setEnriching(false);
       setLoading(false);
     }
-  }, []);
+  }, [startAniHubBatch]);
 
   useEffect(() => {
     const t = setTimeout(() => void load(false), 0);
     return () => clearTimeout(t);
   }, [load]);
 
   const genreChips = useMemo(() => {
     const counts = new Map<string, number>();
     for (const item of items) {
       for (const g of item.categories) {
diff --git a/src/services/recommendations.ts b/src/services/recommendations.ts
index ecc9165..1a16d14 100644
--- a/src/services/recommendations.ts
+++ b/src/services/recommendations.ts
@@ -1,11 +1,13 @@
 import { fetchAnimeMetadata } from '../anitube/fetch';
+import { getSimilar } from '../anihub/client';
+import { getAniHubMap, listMappedByAniHubIds } from '../anihub/map';
 import { catalogRowToEntry, listCatalog } from '../db/catalog';
 import {
   getDb,
   getSetting,
   getTrackedUrls,
   listHiddenRecommendationUrls,
   listSimilarCached,
   listTitles,
   parseGenres,
   setSetting,
@@ -39,20 +41,40 @@ const COMPLETED_WEIGHT = 1;
 const PLANNED_WEIGHT = 0.5;
 const FAVORITE_MULTIPLIER = 1.5;
 const DROPPED_PENALTY = 4;
 const YEAR_PROXIMITY_YEARS = 5;
 const YEAR_PROXIMITY_BOOST = 0.4;
 const DEFAULT_LIMIT = 40;
 const MAX_PER_PRIMARY_GENRE = 8;
 const MAX_REASON_SOURCES = 3;
 const MAX_REASON_SHARED_GENRES = 3;
 const MAX_REASON_TRANSLATIONS = 2;
+const ANIHUB_ENRICH_BUDGET_MS = 2_500;
+
+async function withTimeout<T>(
+  promise: Promise<T>,
+  timeoutMs: number,
+): Promise<T | null> {
+  if (timeoutMs <= 0) return null;
+
+  let timeout: ReturnType<typeof setTimeout> | undefined;
+  try {
+    return await Promise.race([
+      promise,
+      new Promise<null>((resolve) => {
+        timeout = setTimeout(() => resolve(null), timeoutMs);
+      }),
+    ]);
+  } finally {
+    if (timeout) clearTimeout(timeout);
+  }
+}
 
 type HistoryAnchor = {
   title: TitleRow;
   weight: number;
   categories: string[];
   translations: string[];
   animeType: string | null;
   completion: string | null;
   year: number | null;
 };
@@ -461,20 +483,113 @@ export async function buildRecommendations(
       });
     }
     if (source) {
       similarNotes.set(
         item.related_url,
         `AniTube схоже з «${source.name}»`,
       );
     }
   }
 
+  // Optional AniHub similar boost (mapped titles only)
+  try {
+    const deadline = Date.now() + ANIHUB_ENRICH_BUDGET_MS;
+    const remainingBudget = () => deadline - Date.now();
+    const anchorsForAniHub = history
+      .filter((title) => isWatching(title.status) || isCompleted(title.status))
+      .slice(0, 5);
+    anihubAnchors:
+    for (const source of anchorsForAniHub) {
+      if (remainingBudget() <= 0) break;
+
+      const mappedAnchor = await withTimeout(
+        getAniHubMap(source.anitube_url),
+        remainingBudget(),
+      );
+      if (mappedAnchor == null && remainingBudget() <= 0) break;
+      const anihubId = mappedAnchor?.anihub_id;
+      if (anihubId == null) continue;
+
+      let similars: Awaited<ReturnType<typeof getSimilar>> | null = [];
+      try {
+        similars = await withTimeout(getSimilar(anihubId), remainingBudget());
+      } catch {
+        continue;
+      }
+      if (similars == null) break;
+
+      const mapped = await withTimeout(
+        listMappedByAniHubIds(similars.map((item) => item.id)),
+        remainingBudget(),
+      );
+      if (mapped == null) break;
+      for (const sim of similars) {
+        if (remainingBudget() <= 0) break anihubAnchors;
+
+        const relatedUrl = mapped.get(sim.id);
+        if (!relatedUrl) continue;
+        if (tracked.has(relatedUrl) || hidden.has(relatedUrl)) continue;
+
+        const boost = isWatching(source.status) ? 4 : 3;
+        const existing = scoredMap.get(relatedUrl);
+        if (existing) {
+          existing.score += boost;
+          existing.sources = [
+            { name: source.name, contrib: boost },
+            ...existing.sources,
+          ]
+            .sort((a, b) => b.contrib - a.contrib)
+            .slice(0, MAX_REASON_SOURCES);
+        } else {
+          const fromCatalog = catalogByUrl.get(relatedUrl);
+          scoredMap.set(relatedUrl, {
+            entry: fromCatalog ?? {
+              newsId: null,
+              url: relatedUrl,
+              name:
+                sim.title_ukrainian ??
+                sim.title_original ??
+                sim.title_english ??
+                relatedUrl,
+              posterUrl: sim.poster_url ?? null,
+              year: sim.year,
+              episodesCurrent: 0,
+              episodesTotal: sim.episodes_count,
+              completion: 'unknown',
+              categories: [],
+              translations: [],
+              voiceActors: [],
+              rating: null,
+              ratingCount: null,
+              description: null,
+              ageRating: null,
+              animeType: sim.type,
+              dubSubLabel: null,
+              lastListNote: null,
+              scrapedAt: new Date().toISOString(),
+            },
+            score: boost,
+            sources: [{ name: source.name, contrib: boost }],
+            sharedGenres: [],
+            sharedTranslations: [],
+          });
+        }
+        similarNotes.set(
+          relatedUrl,
+          `AniHub схоже з «${source.name}»`,
+        );
+      }
+    }
+  } catch {
+    // AniHub enrichment is optional; keep AniTube recommendations intact.
+  }
+
   const ranked = [...scoredMap.values()].sort(
     (a, b) =>
       b.score - a.score || a.entry.name.localeCompare(b.entry.name, 'uk'),
   );
 
   return applyDiversity(ranked, limit).map((s) =>
     toRecommendation(s, similarNotes.get(s.entry.url)),
   );
 }
 
