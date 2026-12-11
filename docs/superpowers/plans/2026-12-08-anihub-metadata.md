# AniHub Supplementary Metadata Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a thin AniHub client and `anihub_map` so tracked AniTube titles can optionally resolve to `anihub_id` and enrich recommendations/posters/similar, without touching episode tracking, pushes, WebView, or catalog crawl.

**Architecture:** New `src/anihub/` module (client + match + map) parallel to `src/anitube/`. Mapping lives in SQLite `anihub_map`. `recommendations.ts` lazily resolves maps and optionally boosts similar / fills empty posters. AniTube scrape remains source of truth.

**Tech Stack:** Expo SDK 58, TypeScript, `expo-sqlite`, native `fetch` (no new deps). AniHub base URL `https://api.anihub.in.ua`.

## Global Constraints

- AniHub is supplementary only — never replace AniTube scrape for episodes / pushes / WebView / catalog crawl
- Rate limit ≤40 req/min; handle 429 with backoff; AniHub must not block updater
- Confident match only: exact normalized name, or year/type disambiguation among multiples
- Storage: separate `anihub_map` table (`anitube_url` → `anihub_id`)
- Triggers: lazy on enrich + light background batch over tracked `titles`
- No new npm dependencies; no OAuth; no AniHub streaming
- Prefer `npx` (no `bun.lock`); verify with `npx tsc --noEmit` and `npx expo lint`
- Pure helpers verified via `npx --yes tsx` assert scripts (same pattern as notification digest)

## File map

| File | Responsibility |
|------|----------------|
| `src/anihub/constants.ts` | API origin, gap ms, cooldown days |
| `src/anihub/client.ts` | Throttled JSON GET: search / get / similar |
| `src/anihub/match.ts` | Normalize + pick confident candidate |
| `src/anihub/map.ts` | Schema ensure, resolve/upsert, batch |
| `src/db/types.ts` | `AniHubMapRow`, confidence union, list item types |
| `src/db/database.ts` | Call `ensureAniHubMapSchema` from `getDb` opener |
| `src/services/recommendations.ts` | Lazy resolve + optional similar/poster enrich |
| `src/screens/ForYouScreen.tsx` | Fire-and-forget small map batch on load |
| `scripts/test-anihub-match.ts` | Asserts for normalize + match |

---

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

### Task 3: Throttled AniHub client

**Files:**
- Create: `src/anihub/client.ts`

**Interfaces:**
- Consumes: `API_ORIGIN`, `MIN_REQUEST_GAP_MS` from `./constants`; `AniHubListItem` from types
- Produces:
  - `export async function searchAnime(query: string, pageSize?: number): Promise<AniHubListItem[]>`
  - `export async function getAnime(id: number): Promise<AniHubListItem | null>`
  - `export async function getSimilar(id: number): Promise<AniHubListItem[]>`

Mirror the request-chain pattern in `src/anitube/fetch.ts` (shared `requestChain`, `backoffUntil`, `parseRetryAfterMs`, max 3 retries on 429/503).

- [ ] **Step 1: Implement `src/anihub/client.ts`**

```ts
import { API_ORIGIN, MIN_REQUEST_GAP_MS } from './constants';
import type { AniHubListItem } from '../db/types';

const MAX_RETRIES = 3;

let lastRequestAt = 0;
let backoffUntil = 0;
let requestChain: Promise<void> = Promise.resolve();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const asInt = Number(header);
    if (Number.isFinite(asInt) && asInt >= 0) return Math.min(asInt * 1000, 30_000);
    const asDate = Date.parse(header);
    if (Number.isFinite(asDate)) return Math.min(Math.max(0, asDate - Date.now()), 30_000);
  }
  return Math.min(1000 * 2 ** attempt, 12_000);
}

async function waitForSlot(): Promise<void> {
  const run = async () => {
    const now = Date.now();
    const waitMs = Math.max(0, backoffUntil - now, lastRequestAt + MIN_REQUEST_GAP_MS - now);
    if (waitMs > 0) await sleep(waitMs);
    lastRequestAt = Date.now();
  };
  const next = requestChain.then(run, run);
  requestChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

function asListItem(raw: Record<string, unknown>): AniHubListItem | null {
  const id = Number(raw.id);
  if (!Number.isFinite(id)) return null;
  return {
    id,
    title_ukrainian: raw.title_ukrainian != null ? String(raw.title_ukrainian) : null,
    title_original: raw.title_original != null ? String(raw.title_original) : null,
    title_english: raw.title_english != null ? String(raw.title_english) : null,
    type: raw.type != null ? String(raw.type) : null,
    year: raw.year == null ? null : Number(raw.year),
    poster_url: raw.poster_url != null ? String(raw.poster_url) : null,
    episodes_count: raw.episodes_count == null ? null : Number(raw.episodes_count),
  };
}

async function fetchJson(url: string): Promise<unknown> {
  let lastStatus = 0;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await waitForSlot();
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
      },
    });
    lastStatus = response.status;
    if (response.status === 429 || response.status === 503) {
      const pause = parseRetryAfterMs(response.headers.get('Retry-After'), attempt);
      backoffUntil = Date.now() + pause;
      if (attempt < MAX_RETRIES) continue;
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    return await response.json();
  }
  throw new Error(`HTTP ${lastStatus || 429} for ${url}`);
}

export async function searchAnime(query: string, pageSize = 10): Promise<AniHubListItem[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `${API_ORIGIN}/anime?search=${encodeURIComponent(q)}&page_size=${pageSize}`;
  const data = (await fetchJson(url)) as { items?: unknown[] };
  if (!Array.isArray(data.items)) return [];
  return data.items
    .map((row) => asListItem(row as Record<string, unknown>))
    .filter((x): x is AniHubListItem => x != null);
}

export async function getAnime(id: number): Promise<AniHubListItem | null> {
  const data = (await fetchJson(`${API_ORIGIN}/anime/${id}`)) as Record<string, unknown>;
  return asListItem(data);
}

export async function getSimilar(id: number): Promise<AniHubListItem[]> {
  const data = await fetchJson(`${API_ORIGIN}/anime/${id}/similar`);
  if (!Array.isArray(data)) return [];
  return data
    .map((row) => asListItem(row as Record<string, unknown>))
    .filter((x): x is AniHubListItem => x != null);
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`  
Expected: PASS

- [ ] **Step 3: Commit** (only if user asked)

```bash
git add src/anihub/client.ts
git commit -m "feat(anihub): add throttled API client"
```

---

### Task 4: `anihub_map` schema + resolve/batch

**Files:**
- Create: `src/anihub/map.ts`
- Modify: `src/db/database.ts` — after schema bootstrap in `getDb`, call `ensureAniHubMapSchema()` (dynamic import or direct import from `../anihub/map`)

**Interfaces:**
- Consumes: `searchAnime` from `./client`; `pickConfidentMatch` from `./match`; `BATCH_LIMIT`, `MAP_COOLDOWN_DAYS`; `getDb`, `listTitles`; `getCatalogByUrl` from catalog
- Produces:
  - `export async function ensureAniHubMapSchema(): Promise<void>`
  - `export async function getAniHubMap(anitubeUrl: string): Promise<AniHubMapRow | null>`
  - `export async function resolveAniHubId(input: { anitubeUrl: string; name: string; year?: number | null; type?: string | null }): Promise<number | null>`
  - `export async function runAniHubMapBatch(limit?: number): Promise<{ attempted: number; mapped: number }>`
  - `export async function listMappedByAniHubIds(ids: number[]): Promise<Map<number, string>>` — `anihub_id → anitube_url`

- [ ] **Step 1: Implement `src/anihub/map.ts`**

```ts
import { getCatalogByUrl } from '../db/catalog';
import { getDb, listTitles } from '../db/database';
import type { AniHubMapRow, AniHubMatchConfidence } from '../db/types';
import { searchAnime } from './client';
import { BATCH_LIMIT, MAP_COOLDOWN_DAYS } from './constants';
import { pickConfidentMatch } from './match';

let schemaReady = false;

export async function ensureAniHubMapSchema(): Promise<void> {
  if (schemaReady) return;
  const db = await getDb();
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS anihub_map (
      anitube_url TEXT PRIMARY KEY NOT NULL,
      anihub_id INTEGER,
      matched_name TEXT,
      confidence TEXT,
      last_attempt_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_anihub_map_anihub_id ON anihub_map(anihub_id);
  `);
  schemaReady = true;
}

export async function getAniHubMap(anitubeUrl: string): Promise<AniHubMapRow | null> {
  await ensureAniHubMapSchema();
  const db = await getDb();
  return db.getFirstAsync<AniHubMapRow>(
    'SELECT * FROM anihub_map WHERE anitube_url = ?',
    [anitubeUrl],
  );
}

function inCooldown(row: AniHubMapRow | null): boolean {
  if (!row || row.anihub_id != null) return false;
  if (!row.last_attempt_at) return false;
  const t = Date.parse(row.last_attempt_at);
  if (!Number.isFinite(t)) return false;
  return Date.now() - t < MAP_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
}

async function upsertMap(row: {
  anitubeUrl: string;
  anihubId: number | null;
  matchedName: string | null;
  confidence: AniHubMatchConfidence | null;
}): Promise<void> {
  await ensureAniHubMapSchema();
  const db = await getDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO anihub_map (anitube_url, anihub_id, matched_name, confidence, last_attempt_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(anitube_url) DO UPDATE SET
       anihub_id = excluded.anihub_id,
       matched_name = excluded.matched_name,
       confidence = excluded.confidence,
       last_attempt_at = excluded.last_attempt_at,
       updated_at = excluded.updated_at`,
    [row.anitubeUrl, row.anihubId, row.matchedName, row.confidence, now, now],
  );
}

export async function resolveAniHubId(input: {
  anitubeUrl: string;
  name: string;
  year?: number | null;
  type?: string | null;
}): Promise<number | null> {
  await ensureAniHubMapSchema();
  const existing = await getAniHubMap(input.anitubeUrl);
  if (existing?.anihub_id != null) return existing.anihub_id;
  if (inCooldown(existing)) return null;

  try {
    const candidates = await searchAnime(input.name, 10);
    const picked = pickConfidentMatch(input.name, candidates, {
      year: input.year,
      type: input.type,
    });
    if (!picked) {
      await upsertMap({
        anitubeUrl: input.anitubeUrl,
        anihubId: null,
        matchedName: null,
        confidence: null,
      });
      return null;
    }
    await upsertMap({
      anitubeUrl: input.anitubeUrl,
      anihubId: picked.item.id,
      matchedName:
        picked.item.title_ukrainian ??
        picked.item.title_original ??
        picked.item.title_english,
      confidence: picked.confidence,
    });
    return picked.item.id;
  } catch {
    return existing?.anihub_id ?? null;
  }
}

export async function listMappedByAniHubIds(
  ids: number[],
): Promise<Map<number, string>> {
  await ensureAniHubMapSchema();
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(',');
  const rows = await db.getAllAsync<{ anihub_id: number; anitube_url: string }>(
    `SELECT anihub_id, anitube_url FROM anihub_map
     WHERE anihub_id IS NOT NULL AND anihub_id IN (${placeholders})`,
    ids,
  );
  for (const r of rows) out.set(r.anihub_id, r.anitube_url);
  return out;
}

export async function runAniHubMapBatch(
  limit = BATCH_LIMIT,
): Promise<{ attempted: number; mapped: number }> {
  await ensureAniHubMapSchema();
  const titles = await listTitles('all');
  let attempted = 0;
  let mapped = 0;

  for (const t of titles) {
    if (attempted >= limit) break;
    const row = await getAniHubMap(t.anitube_url);
    if (row?.anihub_id != null || inCooldown(row)) continue;

    const cat = await getCatalogByUrl(t.anitube_url);
    attempted += 1;
    const id = await resolveAniHubId({
      anitubeUrl: t.anitube_url,
      name: t.name,
      year: cat?.year ?? null,
      type: cat?.anime_type ?? null,
    });
    if (id != null) mapped += 1;
  }

  return { attempted, mapped };
}
```

- [ ] **Step 2: Wire schema in `getDb`**

In `src/db/database.ts`, import `ensureAniHubMapSchema` from `../anihub/map` and after the existing `CREATE TABLE` / migrate block (before `return db`), add:

```ts
await ensureAniHubMapSchema();
```

**Circular import note:** `map.ts` imports `getDb` from `database.ts`. Prefer calling `ensureAniHubMapSchema` lazily from map APIs only (already done), and from `getDb` **after** `dbPromise` resolves using a late call inside the opener — but if TypeScript/runtime cycle appears, instead call `ensureAniHubMapSchema()` only from map/recommendation entry points (do **not** import map into `database.ts`). Prefer **no import into database.ts**; document that first map call creates the table. Skip modifying `database.ts` if cycle risk — schema ensure on first `map.ts` use is enough.

**Preferred resolution (avoid cycle):** Do **not** modify `database.ts`. Schema is created on first `ensureAniHubMapSchema` from resolve/batch/recommendations.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`  
Expected: PASS

- [ ] **Step 4: Commit** (only if user asked)

```bash
git add src/anihub/map.ts
git commit -m "feat(anihub): add anihub_map resolve and batch"
```

---

### Task 5: Optional enrichment in recommendations + ForYou batch

**Files:**
- Modify: `src/services/recommendations.ts`
- Modify: `src/screens/ForYouScreen.tsx` (fire-and-forget batch once per mount)

**Interfaces:**
- Consumes: `resolveAniHubId`, `getAniHubMap`, `listMappedByAniHubIds`, `runAniHubMapBatch` from `../anihub/map`; `getSimilar`, `getAnime` from `../anihub/client`
- Produces: same public recommendation APIs; internal AniHub similar boost when mapped

- [ ] **Step 1: Add helper in `recommendations.ts`**

Near the similar-boost block inside `buildRecommendations`, after loading `similar` from AniTube cache and before ranking, add an optional AniHub pass:

```ts
import { getAnime, getSimilar } from '../anihub/client';
import { getAniHubMap, listMappedByAniHubIds, resolveAniHubId } from '../anihub/map';
```

Logic (keep AniTube path intact):

1. Cap AniHub work: take up to 5 watching/completed anchors from `history`.
2. For each: `resolveAniHubId({ anitubeUrl: title.anitube_url, name: title.name, year: catalogByUrl.get(...)?.year, type: catalogByUrl.get(...)?.animeType })`.
3. If id: `getSimilar(id)` (catch → []).
4. Collect similar AniHub ids → `listMappedByAniHubIds` to get AniTube URLs already mapped.
5. For each mapped URL not tracked/hidden: apply same boost pattern as AniTube `similar` (watching → +4, else +3), reason note `AniHub схоже з «Name»`.
6. Poster fill: when building `toRecommendation`, if `posterUrl` empty and we have a map for that URL, optionally `getAnime(anihub_id)` once — **only** for items in the final diversity list, max few calls. Simpler YAGNI: fill poster only when the catalog/similar entry already lacks poster **and** `getAniHubMap` has id — use a small in-memory cache of `getAnime` during this build. If this adds too many requests, skip poster fill in v1 and only do similar boost (spec allows optional).

**YAGNI default for this task:** implement similar boost + lazy resolve; skip bulk poster fetch unless an entry in the similar boost path already has `poster_url` from AniHub list item — when creating synthetic catalog entries for unmapped-from-catalog URLs that somehow map, prefer AniHub poster from the similar list item only when `related` came from AniHub and we already have `poster_url` on the list item. Do not call `getAnime` in a loop.

Concrete insert after the AniTube similar loop (still inside `buildRecommendations`):

```ts
  // Optional AniHub similar boost (mapped titles only)
  try {
    const anchorsForAniHub = history
      .filter((t) => isWatching(t.status) || isCompleted(t.status))
      .slice(0, 5);
    for (const source of anchorsForAniHub) {
      const cat = catalogByUrl.get(source.anitube_url);
      const anihubId = await resolveAniHubId({
        anitubeUrl: source.anitube_url,
        name: source.name,
        year: cat?.year ?? null,
        type: cat?.animeType ?? null,
      });
      if (anihubId == null) continue;
      let similars: Awaited<ReturnType<typeof getSimilar>> = [];
      try {
        similars = await getSimilar(anihubId);
      } catch {
        continue;
      }
      const mapped = await listMappedByAniHubIds(similars.map((s) => s.id));
      for (const sim of similars) {
        const relatedUrl = mapped.get(sim.id);
        if (!relatedUrl) continue;
        if (tracked.has(relatedUrl) || hidden.has(relatedUrl)) continue;
        const boost = isWatching(source.status) ? 4 : 3;
        const existing = scoredMap.get(relatedUrl);
        if (existing) {
          existing.score += boost;
          existing.sources = [
            { name: source.name, contrib: boost },
            ...existing.sources,
          ]
            .sort((a, b) => b.contrib - a.contrib)
            .slice(0, MAX_REASON_SOURCES);
        } else {
          const fromCatalog = catalogByUrl.get(relatedUrl);
          scoredMap.set(relatedUrl, {
            entry: fromCatalog ?? {
              newsId: null,
              url: relatedUrl,
              name: sim.title_ukrainian ?? sim.title_original ?? sim.title_english ?? relatedUrl,
              posterUrl: sim.poster_url ?? null,
              year: sim.year,
              episodesCurrent: 0,
              episodesTotal: sim.episodes_count,
              completion: 'unknown',
              categories: [],
              translations: [],
              voiceActors: [],
              rating: null,
              ratingCount: null,
              description: null,
              ageRating: null,
              animeType: sim.type,
              dubSubLabel: null,
              lastListNote: null,
              scrapedAt: new Date().toISOString(),
            },
            score: boost,
            sources: [{ name: source.name, contrib: boost }],
            sharedGenres: [],
            sharedTranslations: [],
          });
        }
        similarNotes.set(relatedUrl, `AniHub схоже з «${source.name}»`);
      }
    }
  } catch {
    // AniHub optional — ignore total failure
  }
```

- [ ] **Step 2: Fire-and-forget batch from ForYou**

In `ForYouScreen.tsx`, import `runAniHubMapBatch` and inside the existing mount/`useEffect` that loads recommendations (after catalog ensure), add:

```ts
void runAniHubMapBatch().catch(() => undefined);
```

Do not await it for UI; do not show errors.

- [ ] **Step 3: Typecheck + lint**

Run:

```bash
npx tsc --noEmit
npx expo lint
```

Expected: both clean (no new errors in touched files).

- [ ] **Step 4: Re-run match asserts**

Run: `npx --yes tsx scripts/test-anihub-match.ts`  
Expected: `anihub match tests passed`

- [ ] **Step 5: Commit** (only if user asked)

```bash
git add src/services/recommendations.ts src/screens/ForYouScreen.tsx
git commit -m "feat(anihub): enrich recommendations when mapped"
```

---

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
