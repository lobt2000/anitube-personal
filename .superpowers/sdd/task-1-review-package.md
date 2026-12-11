# Review package Task 1
## Commits
0ac9f17 feat(anihub): add constants and map types

## Stat
 src/anihub/constants.ts |  9 +++++++++
 src/db/types.ts         | 23 +++++++++++++++++++++++
 2 files changed, 32 insertions(+)

## Diff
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
diff --git a/src/db/types.ts b/src/db/types.ts
index 0e657ed..d255d3b 100644
--- a/src/db/types.ts
+++ b/src/db/types.ts
@@ -111,11 +111,34 @@ export interface CatalogRow {
   last_list_note: string | null;
   scraped_at: string;
 }
 
 export interface CatalogMeta {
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
