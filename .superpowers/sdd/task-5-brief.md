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
