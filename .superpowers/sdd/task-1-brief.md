### Task 1: Types + AniHub constants

**Files:**
- Create: `src/anihub/constants.ts`
- Modify: `src/db/types.ts` (append types at end)

**Interfaces:**
- Consumes: nothing
- Produces:
  - `API_ORIGIN`, `MIN_REQUEST_GAP_MS`, `MAP_COOLDOWN_DAYS`, `BATCH_LIMIT`
  - `export type AniHubMatchConfidence = 'exact' | 'disambiguated'`
  - `export interface AniHubMapRow { anitube_url: string; anihub_id: number | null; matched_name: string | null; confidence: AniHubMatchConfidence | null; last_attempt_at: string | null; updated_at: string }`
  - `export interface AniHubListItem { id: number; title_ukrainian: string | null; title_original: string | null; title_english: string | null; type: string | null; year: number | null; poster_url: string | null; episodes_count: number | null }`

- [ ] **Step 1: Add constants**

Create `src/anihub/constants.ts`:

```ts
export const API_ORIGIN = 'https://api.anihub.in.ua';

/** ≤40 req/min → ≥1500ms between requests */
export const MIN_REQUEST_GAP_MS = 1500;

export const MAP_COOLDOWN_DAYS = 7;

/** Max unresolved titles to attempt per background/lazy batch */
export const BATCH_LIMIT = 5;
```

- [ ] **Step 2: Append types to `src/db/types.ts`**

Add at end of file:

```ts
export type AniHubMatchConfidence = 'exact' | 'disambiguated';

export interface AniHubMapRow {
  anitube_url: string;
  anihub_id: number | null;
  matched_name: string | null;
  confidence: AniHubMatchConfidence | null;
  last_attempt_at: string | null;
  updated_at: string;
}

/** Subset of AniHub `/anime` list/detail fields used by the app */
export interface AniHubListItem {
  id: number;
  title_ukrainian: string | null;
  title_original: string | null;
  title_english: string | null;
  type: string | null;
  year: number | null;
  poster_url: string | null;
  episodes_count: number | null;
}
```

- [ ] **Step 3: Typecheck types-only touch**

Run: `npx tsc --noEmit`  
Expected: PASS (no runtime yet)

- [ ] **Step 4: Commit** (only if user asked to commit)

```bash
git add src/anihub/constants.ts src/db/types.ts
git commit -m "feat(anihub): add constants and map types"
```

---
