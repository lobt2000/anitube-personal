### Task 2: Pure match helpers + assert script

**Files:**
- Create: `src/anihub/match.ts`
- Create: `scripts/test-anihub-match.ts`
- Test: `npx --yes tsx scripts/test-anihub-match.ts`

**Interfaces:**
- Consumes: `AniHubListItem`, `AniHubMatchConfidence` from `../db/types`
- Produces:
  - `export function normalizeTitle(name: string): string`
  - `export function pickConfidentMatch(queryName: string, candidates: AniHubListItem[], hints?: { year?: number | null; type?: string | null }): { item: AniHubListItem; confidence: AniHubMatchConfidence } | null`

- [ ] **Step 1: Write the failing test**

Create `scripts/test-anihub-match.ts`:

```ts
import assert from 'node:assert/strict';
import { normalizeTitle, pickConfidentMatch } from '../src/anihub/match';
import type { AniHubListItem } from '../src/db/types';

assert.equal(normalizeTitle('  Наруто!! '), 'наруто');
assert.equal(normalizeTitle('Naruto: Shippuuden'), 'naruto shippuuden');

const naruto: AniHubListItem = {
  id: 5480,
  title_ukrainian: 'Наруто',
  title_original: 'Naruto',
  title_english: 'Naruto',
  type: 'tv',
  year: 2002,
  poster_url: null,
  episodes_count: 220,
};
const ship: AniHubListItem = {
  id: 5481,
  title_ukrainian: 'Наруто: Ураганні хроніки',
  title_original: 'Naruto: Shippuuden',
  title_english: 'Naruto Shippuden',
  type: 'tv',
  year: 2007,
  poster_url: null,
  episodes_count: 500,
};

const exact = pickConfidentMatch('Наруто', [naruto, ship]);
assert.equal(exact?.item.id, 5480);
assert.equal(exact?.confidence, 'exact');

const none = pickConfidentMatch('Повне неіснуюче аніме XYZ', [naruto, ship]);
assert.equal(none, null);

const ambig = pickConfidentMatch('Something', [
  { ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 },
  { ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 },
]);
assert.equal(ambig, null);

const dis = pickConfidentMatch(
  'Something',
  [
    { ...naruto, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2002 },
    { ...ship, id: 99, title_ukrainian: 'Something', title_original: 'Something', title_english: 'Something', year: 2007 },
  ],
  { year: 2007 },
);
assert.equal(dis?.item.id, 99);
assert.equal(dis?.confidence, 'disambiguated');

console.log('anihub match tests passed');
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx --yes tsx scripts/test-anihub-match.ts`  
Expected: FAIL — cannot resolve `../src/anihub/match`

- [ ] **Step 3: Implement `src/anihub/match.ts`**

```ts
import type { AniHubListItem, AniHubMatchConfidence } from '../db/types';

export function normalizeTitle(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ʼ'`´]/g, '')
    .replace(/[!?.,:;'"«»„""()[\]{}]/g, ' ')
    .replace(/[:：]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function candidateNames(item: AniHubListItem): string[] {
  return [item.title_ukrainian, item.title_original, item.title_english]
    .filter((x): x is string => !!x && x.trim().length > 0)
    .map(normalizeTitle);
}

function exactHits(queryName: string, candidates: AniHubListItem[]): AniHubListItem[] {
  const q = normalizeTitle(queryName);
  if (!q) return [];
  return candidates.filter((c) => candidateNames(c).includes(q));
}

function normalizeType(t: string | null | undefined): string | null {
  if (!t) return null;
  return t.trim().toLowerCase();
}

export function pickConfidentMatch(
  queryName: string,
  candidates: AniHubListItem[],
  hints?: { year?: number | null; type?: string | null },
): { item: AniHubListItem; confidence: AniHubMatchConfidence } | null {
  const hits = exactHits(queryName, candidates);
  if (hits.length === 1) return { item: hits[0], confidence: 'exact' };
  if (hits.length === 0) return null;

  let filtered = hits;
  const year = hints?.year;
  if (year != null) {
    const byYear = filtered.filter((c) => c.year === year);
    if (byYear.length === 1) return { item: byYear[0], confidence: 'disambiguated' };
    if (byYear.length > 1) filtered = byYear;
    else return null;
  }

  const type = normalizeType(hints?.type);
  if (type) {
    const byType = filtered.filter((c) => normalizeType(c.type) === type);
    if (byType.length === 1) return { item: byType[0], confidence: 'disambiguated' };
  }

  return null;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx --yes tsx scripts/test-anihub-match.ts`  
Expected: `anihub match tests passed`

- [ ] **Step 5: Commit** (only if user asked)

```bash
git add src/anihub/match.ts scripts/test-anihub-match.ts
git commit -m "feat(anihub): add confident title matching"
```

---
