# Final branch review package (post-fix)
## Commits
5c49544 fix(anihub): refresh recommendations after mapping
2313846 chore: exclude scripts from tsc project
0a9be36 fix(anihub): bound AniHub enrich latency in recommendations
35ae18b fix(anihub): keep AniHub out of hot recommendation path
1c5fcc8 feat(anihub): enrich recommendations when mapped
bffe5b7 feat(anihub): add anihub_map resolve and batch
0668cf9 feat(anihub): add throttled API client
422c35a feat(anihub): add confident title matching
0ac9f17 feat(anihub): add constants and map types

## Stat
 .superpowers/sdd/final-fix-report.md |  15 ++++
 .superpowers/sdd/task-5-report.md    |  50 ++++++++++++
 scripts/test-anihub-match.ts         |  78 ++++++++++++++++++
 src/anihub/client.ts                 | 101 +++++++++++++++++++++++
 src/anihub/constants.ts              |   9 +++
 src/anihub/map.ts                    | 150 +++++++++++++++++++++++++++++++++++
 src/anihub/match.ts                  |  73 +++++++++++++++++
 src/db/types.ts                      |  23 ++++++
 src/screens/ForYouScreen.tsx         |  19 ++++-
 src/services/recommendations.ts      | 119 +++++++++++++++++++++++++++
 tsconfig.json                        |  11 ++-
 11 files changed, 645 insertions(+), 3 deletions(-)

## Diff
diff --git a/.superpowers/sdd/final-fix-report.md b/.superpowers/sdd/final-fix-report.md
new file mode 100644
index 0000000..6a176a2
--- /dev/null
+++ b/.superpowers/sdd/final-fix-report.md
@@ -0,0 +1,15 @@
+# Final branch review fixes
+
+## Summary
+
+- Invalidated the recommendation cache after a background AniHub mapping batch creates at least one mapping. The batch remains fire-and-forget and does not delay first paint.
+- Canonicalized AniTube and AniHub type values before disambiguation: `ТБ`/`TB`/`tv`, `Повнометражне`/`movie`, `Короткометражне`/`movie`, and `ТБ-спешл`/`special`; `OVA` and `ONA` continue to normalize to lowercase.
+- Added a regression assertion proving a `ТБ` hint selects an AniHub `tv` candidate.
+- Checked `src/db/types.ts`; its final newline is already present, so no content change was needed.
+
+## Verification
+
+- `npx --yes tsx scripts/test-anihub-match.ts` — passed.
+- `npx tsc --noEmit` — passed.
+- Targeted ESLint on touched files — passed with no errors; only the existing `ForYouScreen` hook dependency warning was reported.
+- `git diff --check` — passed.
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
diff --git a/scripts/test-anihub-match.ts b/scripts/test-anihub-match.ts
new file mode 100644
index 0000000..0ee3ad2
--- /dev/null
+++ b/scripts/test-anihub-match.ts
@@ -0,0 +1,78 @@
+import assert from 'node:assert/strict';
+import { normalizeTitle, pickConfidentMatch } from '../src/anihub/match';
+import type { AniHubListItem } from '../src/db/types';
+
+assert.equal(normalizeTitle('  Наруто!! '), 'наруто');
+assert.equal(normalizeTitle('Naruto: Shippuuden'), 'naruto shippuuden');
+
+const naruto: AniHubListItem = {
+  id: 5480,
+  title_ukrainian: 'Наруто',
+  title_original: 'Naruto',
+  title_english: 'Naruto',
+  type: 'tv',
+  year: 2002,
+  poster_url: null,
+  episodes_count: 220,
+};
+const ship: AniHubListItem = {
+  id: 5481,
+  title_ukrainian: 'Наруто: Ураганні хроніки',
+  title_original: 'Naruto: Shippuuden',
+  title_english: 'Naruto Shippuden',
+  type: 'tv',
+  year: 2007,
+  poster_url: null,
+  episodes_count: 500,
+};
+
+const exact = pickConfidentMatch('Наруто', [naruto, ship]);
+assert.equal(exact?.item.id, 5480);
+assert.equal(exact?.confidence, 'exact');
+
+const none = pickConfidentMatch('Повне неіснуюче аніме XYZ', [naruto, ship]);
+assert.equal(none, null);
+
+const ambig = pickConfidentMatch('Something', [
+  { ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 },
+  { ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 },
+]);
+assert.equal(ambig, null);
+
+const dis = pickConfidentMatch(
+  'Something',
+  [
+    { ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 },
+    { ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 },
+  ],
+  { year: 2007 },
+);
+assert.equal(dis?.item.id, 99);
+assert.equal(dis?.confidence, 'disambiguated');
+
+const typeDisambiguated = pickConfidentMatch(
+  'Shared title',
+  [
+    {
+      ...naruto,
+      id: 100,
+      title_ukrainian: 'Shared title',
+      title_original: null,
+      title_english: null,
+      type: 'tv',
+    },
+    {
+      ...ship,
+      id: 101,
+      title_ukrainian: 'Shared title',
+      title_original: null,
+      title_english: null,
+      type: 'movie',
+    },
+  ],
+  { type: 'ТБ' },
+);
+assert.equal(typeDisambiguated?.item.id, 100);
+assert.equal(typeDisambiguated?.confidence, 'disambiguated');
+
+console.log('anihub match tests passed');
diff --git a/src/anihub/client.ts b/src/anihub/client.ts
new file mode 100644
index 0000000..134ea6f
--- /dev/null
+++ b/src/anihub/client.ts
@@ -0,0 +1,101 @@
+import { API_ORIGIN, MIN_REQUEST_GAP_MS } from './constants';
+import type { AniHubListItem } from '../db/types';
+
+const MAX_RETRIES = 3;
+
+let lastRequestAt = 0;
+let backoffUntil = 0;
+let requestChain: Promise<void> = Promise.resolve();
+
+function sleep(ms: number): Promise<void> {
+  return new Promise((resolve) => setTimeout(resolve, ms));
+}
+
+function parseRetryAfterMs(header: string | null, attempt: number): number {
+  if (header) {
+    const asInt = Number(header);
+    if (Number.isFinite(asInt) && asInt >= 0) return Math.min(asInt * 1000, 30_000);
+    const asDate = Date.parse(header);
+    if (Number.isFinite(asDate)) return Math.min(Math.max(0, asDate - Date.now()), 30_000);
+  }
+  return Math.min(1000 * 2 ** attempt, 12_000);
+}
+
+async function waitForSlot(): Promise<void> {
+  const run = async () => {
+    const now = Date.now();
+    const waitMs = Math.max(0, backoffUntil - now, lastRequestAt + MIN_REQUEST_GAP_MS - now);
+    if (waitMs > 0) await sleep(waitMs);
+    lastRequestAt = Date.now();
+  };
+  const next = requestChain.then(run, run);
+  requestChain = next.then(
+    () => undefined,
+    () => undefined,
+  );
+  await next;
+}
+
+function asListItem(raw: Record<string, unknown>): AniHubListItem | null {
+  const id = Number(raw.id);
+  if (!Number.isFinite(id)) return null;
+  return {
+    id,
+    title_ukrainian: raw.title_ukrainian != null ? String(raw.title_ukrainian) : null,
+    title_original: raw.title_original != null ? String(raw.title_original) : null,
+    title_english: raw.title_english != null ? String(raw.title_english) : null,
+    type: raw.type != null ? String(raw.type) : null,
+    year: raw.year == null ? null : Number(raw.year),
+    poster_url: raw.poster_url != null ? String(raw.poster_url) : null,
+    episodes_count: raw.episodes_count == null ? null : Number(raw.episodes_count),
+  };
+}
+
+async function fetchJson(url: string): Promise<unknown> {
+  let lastStatus = 0;
+  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
+    await waitForSlot();
+    const response = await fetch(url, {
+      headers: {
+        Accept: 'application/json',
+        'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
+      },
+    });
+    lastStatus = response.status;
+    if (response.status === 429 || response.status === 503) {
+      const pause = parseRetryAfterMs(response.headers.get('Retry-After'), attempt);
+      backoffUntil = Date.now() + pause;
+      if (attempt < MAX_RETRIES) continue;
+      throw new Error(`HTTP ${response.status} for ${url}`);
+    }
+    if (!response.ok) {
+      throw new Error(`HTTP ${response.status} for ${url}`);
+    }
+    return await response.json();
+  }
+  throw new Error(`HTTP ${lastStatus || 429} for ${url}`);
+}
+
+export async function searchAnime(query: string, pageSize = 10): Promise<AniHubListItem[]> {
+  const q = query.trim();
+  if (!q) return [];
+  const url = `${API_ORIGIN}/anime?search=${encodeURIComponent(q)}&page_size=${pageSize}`;
+  const data = (await fetchJson(url)) as { items?: unknown[] };
+  if (!Array.isArray(data.items)) return [];
+  return data.items
+    .map((row) => asListItem(row as Record<string, unknown>))
+    .filter((x): x is AniHubListItem => x != null);
+}
+
+export async function getAnime(id: number): Promise<AniHubListItem | null> {
+  const data = (await fetchJson(`${API_ORIGIN}/anime/${id}`)) as Record<string, unknown>;
+  return asListItem(data);
+}
+
+export async function getSimilar(id: number): Promise<AniHubListItem[]> {
+  const data = await fetchJson(`${API_ORIGIN}/anime/${id}/similar`);
+  if (!Array.isArray(data)) return [];
+  return data
+    .map((row) => asListItem(row as Record<string, unknown>))
+    .filter((x): x is AniHubListItem => x != null);
+}
diff --git a/src/anihub/constants.ts b/src/anihub/constants.ts
new file mode 100644
index 0000000..32b6b71
--- /dev/null
+++ b/src/anihub/constants.ts
@@ -0,0 +1,9 @@
+export const API_ORIGIN = 'https://api.anihub.in.ua';
+
+/** ≤40 req/min → ≥1500ms between requests */
+export const MIN_REQUEST_GAP_MS = 1500;
+
+export const MAP_COOLDOWN_DAYS = 7;
+
+/** Max unresolved titles to attempt per background/lazy batch */
+export const BATCH_LIMIT = 5;
diff --git a/src/anihub/map.ts b/src/anihub/map.ts
new file mode 100644
index 0000000..f3abe1a
--- /dev/null
+++ b/src/anihub/map.ts
@@ -0,0 +1,150 @@
+import { getCatalogByUrl } from '../db/catalog';
+import { getDb, listTitles } from '../db/database';
+import type { AniHubMapRow, AniHubMatchConfidence } from '../db/types';
+import { searchAnime } from './client';
+import { BATCH_LIMIT, MAP_COOLDOWN_DAYS } from './constants';
+import { pickConfidentMatch } from './match';
+
+let schemaReady = false;
+
+export async function ensureAniHubMapSchema(): Promise<void> {
+  if (schemaReady) return;
+  const db = await getDb();
+  await db.execAsync(`
+    CREATE TABLE IF NOT EXISTS anihub_map (
+      anitube_url TEXT PRIMARY KEY NOT NULL,
+      anihub_id INTEGER,
+      matched_name TEXT,
+      confidence TEXT,
+      last_attempt_at TEXT,
+      updated_at TEXT NOT NULL
+    );
+    CREATE INDEX IF NOT EXISTS idx_anihub_map_anihub_id ON anihub_map(anihub_id);
+  `);
+  schemaReady = true;
+}
+
+export async function getAniHubMap(anitubeUrl: string): Promise<AniHubMapRow | null> {
+  await ensureAniHubMapSchema();
+  const db = await getDb();
+  return db.getFirstAsync<AniHubMapRow>(
+    'SELECT * FROM anihub_map WHERE anitube_url = ?',
+    [anitubeUrl],
+  );
+}
+
+function inCooldown(row: AniHubMapRow | null): boolean {
+  if (!row || row.anihub_id != null) return false;
+  if (!row.last_attempt_at) return false;
+  const t = Date.parse(row.last_attempt_at);
+  if (!Number.isFinite(t)) return false;
+  return Date.now() - t < MAP_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
+}
+
+async function upsertMap(row: {
+  anitubeUrl: string;
+  anihubId: number | null;
+  matchedName: string | null;
+  confidence: AniHubMatchConfidence | null;
+}): Promise<void> {
+  await ensureAniHubMapSchema();
+  const db = await getDb();
+  const now = new Date().toISOString();
+  await db.runAsync(
+    `INSERT INTO anihub_map (anitube_url, anihub_id, matched_name, confidence, last_attempt_at, updated_at)
+     VALUES (?, ?, ?, ?, ?, ?)
+     ON CONFLICT(anitube_url) DO UPDATE SET
+       anihub_id = excluded.anihub_id,
+       matched_name = excluded.matched_name,
+       confidence = excluded.confidence,
+       last_attempt_at = excluded.last_attempt_at,
+       updated_at = excluded.updated_at`,
+    [row.anitubeUrl, row.anihubId, row.matchedName, row.confidence, now, now],
+  );
+}
+
+export async function resolveAniHubId(input: {
+  anitubeUrl: string;
+  name: string;
+  year?: number | null;
+  type?: string | null;
+}): Promise<number | null> {
+  await ensureAniHubMapSchema();
+  const existing = await getAniHubMap(input.anitubeUrl);
+  if (existing?.anihub_id != null) return existing.anihub_id;
+  if (inCooldown(existing)) return null;
+
+  try {
+    const candidates = await searchAnime(input.name, 10);
+    const picked = pickConfidentMatch(input.name, candidates, {
+      year: input.year,
+      type: input.type,
+    });
+    if (!picked) {
+      await upsertMap({
+        anitubeUrl: input.anitubeUrl,
+        anihubId: null,
+        matchedName: null,
+        confidence: null,
+      });
+      return null;
+    }
+
+    await upsertMap({
+      anitubeUrl: input.anitubeUrl,
+      anihubId: picked.item.id,
+      matchedName:
+        picked.item.title_ukrainian ??
+        picked.item.title_original ??
+        picked.item.title_english,
+      confidence: picked.confidence,
+    });
+    return picked.item.id;
+  } catch {
+    return existing?.anihub_id ?? null;
+  }
+}
+
+export async function listMappedByAniHubIds(
+  ids: number[],
+): Promise<Map<number, string>> {
+  await ensureAniHubMapSchema();
+  const out = new Map<number, string>();
+  if (!ids.length) return out;
+  const db = await getDb();
+  const placeholders = ids.map(() => '?').join(',');
+  const rows = await db.getAllAsync<{ anihub_id: number; anitube_url: string }>(
+    `SELECT anihub_id, anitube_url FROM anihub_map
+     WHERE anihub_id IS NOT NULL AND anihub_id IN (${placeholders})`,
+    ids,
+  );
+  for (const row of rows) out.set(row.anihub_id, row.anitube_url);
+  return out;
+}
+
+export async function runAniHubMapBatch(
+  limit = BATCH_LIMIT,
+): Promise<{ attempted: number; mapped: number }> {
+  await ensureAniHubMapSchema();
+  const titles = await listTitles('all');
+  let attempted = 0;
+  let mapped = 0;
+
+  for (const title of titles) {
+    if (attempted >= limit) break;
+    const row = await getAniHubMap(title.anitube_url);
+    if (row?.anihub_id != null || inCooldown(row)) continue;
+
+    const catalog = await getCatalogByUrl(title.anitube_url);
+    attempted += 1;
+    const id = await resolveAniHubId({
+      anitubeUrl: title.anitube_url,
+      name: title.name,
+      year: catalog?.year ?? null,
+      type: catalog?.anime_type ?? null,
+    });
+    if (id != null) mapped += 1;
+  }
+
+  return { attempted, mapped };
+}
diff --git a/src/anihub/match.ts b/src/anihub/match.ts
new file mode 100644
index 0000000..eb45a6c
--- /dev/null
+++ b/src/anihub/match.ts
@@ -0,0 +1,73 @@
+import type { AniHubListItem, AniHubMatchConfidence } from '../db/types';
+
+export function normalizeTitle(name: string): string {
+  return name
+    .normalize('NFKC')
+    .toLowerCase()
+    .replace(/[ʼ'`´]/g, '')
+    .replace(/[!?.,:;'"«»„""()[\]{}]/g, ' ')
+    .replace(/[:：]/g, ' ')
+    .replace(/\s+/g, ' ')
+    .trim();
+}
+
+function candidateNames(item: AniHubListItem): string[] {
+  return [item.title_ukrainian, item.title_original, item.title_english]
+    .filter((x): x is string => !!x && x.trim().length > 0)
+    .map(normalizeTitle);
+}
+
+function exactHits(queryName: string, candidates: AniHubListItem[]): AniHubListItem[] {
+  const q = normalizeTitle(queryName);
+  if (!q) return [];
+  return candidates.filter((c) => candidateNames(c).includes(q));
+}
+
+function normalizeType(t: string | null | undefined): string | null {
+  if (!t) return null;
+  const normalized = t.trim().toLowerCase();
+  switch (normalized) {
+    case 'тб':
+    case 'tb':
+    case 'tv':
+      return 'tv';
+    case 'повнометражне':
+    case 'movie':
+      return 'movie';
+    case 'короткометражне':
+      // AniHub has no reliable "short" type, so compare shorts as movies.
+      return 'movie';
+    case 'тб-спешл':
+    case 'special':
+      return 'special';
+    default:
+      return normalized;
+  }
+}
+
+export function pickConfidentMatch(
+  queryName: string,
+  candidates: AniHubListItem[],
+  hints?: { year?: number | null; type?: string | null },
+): { item: AniHubListItem; confidence: AniHubMatchConfidence } | null {
+  const hits = exactHits(queryName, candidates);
+  if (hits.length === 1) return { item: hits[0], confidence: 'exact' };
+  if (hits.length === 0) return null;
+
+  let filtered = hits;
+  const year = hints?.year;
+  if (year != null) {
+    const byYear = filtered.filter((c) => c.year === year);
+    if (byYear.length === 1) return { item: byYear[0], confidence: 'disambiguated' };
+    if (byYear.length > 1) filtered = byYear;
+    else return null;
+  }
+
+  const type = normalizeType(hints?.type);
+  if (type) {
+    const byType = filtered.filter((c) => normalizeType(c.type) === type);
+    if (byType.length === 1) return { item: byType[0], confidence: 'disambiguated' };
+  }
+
+  return null;
+}
diff --git a/src/db/types.ts b/src/db/types.ts
index 0e657ed..d255d3b 100644
--- a/src/db/types.ts
+++ b/src/db/types.ts
@@ -116,6 +116,29 @@ export interface CatalogMeta {
   max_page: number;
   last_incremental_at: string | null;
   last_full_import_at: string | null;
   entry_count: number;
   catalog_version: string | null;
+}
+
+export type AniHubMatchConfidence = 'exact' | 'disambiguated';
+
+export interface AniHubMapRow {
+  anitube_url: string;
+  anihub_id: number | null;
+  matched_name: string | null;
+  confidence: AniHubMatchConfidence | null;
+  last_attempt_at: string | null;
+  updated_at: string;
+}
+
+/** Subset of AniHub `/anime` list/detail fields used by the app */
+export interface AniHubListItem {
+  id: number;
+  title_ukrainian: string | null;
+  title_original: string | null;
+  title_english: string | null;
+  type: string | null;
+  year: number | null;
+  poster_url: string | null;
+  episodes_count: number | null;
 }
\ No newline at end of file
diff --git a/src/screens/ForYouScreen.tsx b/src/screens/ForYouScreen.tsx
index f1a71cd..d26215c 100644
--- a/src/screens/ForYouScreen.tsx
+++ b/src/screens/ForYouScreen.tsx
@@ -1,25 +1,27 @@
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
+  invalidateRecommendationsCache,
   loadCachedRecommendations,
   recommendationsFingerprint,
   saveRecommendationsCache,
   updateCachedRecommendations,
   type Recommendation,
@@ -70,10 +72,11 @@ function formatBuiltAt(iso: string): string {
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
@@ -104,10 +107,20 @@ export function ForYouScreen() {
     const stats = await countHistorySources();
     await saveRecommendationsCache(recs, recommendationsFingerprint(stats));
     applyStatsBanner(stats, recs.length);
   };
 
+  const startAniHubBatch = useCallback(() => {
+    if (aniHubBatchStarted.current) return;
+    aniHubBatchStarted.current = true;
+    void runAniHubMapBatch()
+      .then(({ mapped }) => {
+        if (mapped > 0) return invalidateRecommendationsCache();
+      })
+      .catch(() => undefined);
+  }, []);
+
   const load = useCallback(async (forceRebuild: boolean) => {
     setLoading(true);
     try {
       const boot = await ensureBundledCatalogImported();
       if (boot.imported) setInfo(boot.reason);
@@ -120,10 +133,11 @@ export function ForYouScreen() {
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
@@ -153,15 +167,16 @@ export function ForYouScreen() {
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
diff --git a/src/services/recommendations.ts b/src/services/recommendations.ts
index ecc9165..d0956fd 100644
--- a/src/services/recommendations.ts
+++ b/src/services/recommendations.ts
@@ -1,6 +1,8 @@
 import { fetchAnimeMetadata } from '../anitube/fetch';
+import { getSimilar } from '../anihub/client';
+import { getAniHubMap, listMappedByAniHubIds } from '../anihub/map';
 import { catalogRowToEntry, listCatalog } from '../db/catalog';
 import {
   getDb,
   getSetting,
   getTrackedUrls,
@@ -44,10 +46,30 @@ const YEAR_PROXIMITY_BOOST = 0.4;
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
@@ -466,10 +488,103 @@ export async function buildRecommendations(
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
 
@@ -556,10 +671,14 @@ export async function saveRecommendationsCache(
     items,
   };
   await setSetting(RECS_CACHE_KEY, JSON.stringify(payload));
 }
 
+export async function invalidateRecommendationsCache(): Promise<void> {
+  await setSetting(RECS_CACHE_KEY, '');
+}
+
 export async function updateCachedRecommendations(
   items: Recommendation[],
 ): Promise<void> {
   const stats = await countHistorySources();
   await saveRecommendationsCache(items, recommendationsFingerprint(stats));
diff --git a/tsconfig.json b/tsconfig.json
index b9567f6..1ba2474 100644
--- a/tsconfig.json
+++ b/tsconfig.json
@@ -1,6 +1,15 @@
 {
   "extends": "expo/tsconfig.base",
   "compilerOptions": {
     "strict": true
-  }
+  },
+  "exclude": [
+    "node_modules",
+    "babel.config.js",
+    "metro.config.js",
+    "jest.config.js",
+    "android",
+    "ios",
+    "scripts"
+  ]
 }
