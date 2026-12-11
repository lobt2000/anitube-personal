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
