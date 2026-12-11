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
