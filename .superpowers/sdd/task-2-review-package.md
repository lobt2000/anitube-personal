# Review package Task 2
## Commits
422c35a feat(anihub): add confident title matching

## Stat
 scripts/test-anihub-match.ts | 53 +++++++++++++++++++++++++++++++++++++++++
 src/anihub/match.ts          | 56 ++++++++++++++++++++++++++++++++++++++++++++
 2 files changed, 109 insertions(+)

## Diff
diff --git a/scripts/test-anihub-match.ts b/scripts/test-anihub-match.ts
new file mode 100644
index 0000000..f3c091d
--- /dev/null
+++ b/scripts/test-anihub-match.ts
@@ -0,0 +1,53 @@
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
+console.log('anihub match tests passed');
diff --git a/src/anihub/match.ts b/src/anihub/match.ts
new file mode 100644
index 0000000..f4695bc
--- /dev/null
+++ b/src/anihub/match.ts
@@ -0,0 +1,56 @@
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
+  return t.trim().toLowerCase();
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
