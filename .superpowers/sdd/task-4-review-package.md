# Review package Task 4
## Commits
bffe5b7 feat(anihub): add anihub_map resolve and batch

## Stat
 src/anihub/map.ts | 150 ++++++++++++++++++++++++++++++++++++++++++++++++++++++
 1 file changed, 150 insertions(+)

## Diff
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
