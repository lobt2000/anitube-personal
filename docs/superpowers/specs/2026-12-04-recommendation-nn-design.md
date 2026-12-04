# Catalog nearest-neighbor recommendations

## Goal

Propose anime similar to the user’s taste lists using the local AniTube catalog. AniTube «Схоже Аніме» is an optional boost only when `similar_cache` has rows (detail-page fetch often fails behind Cloudflare).

## Inputs

- Positive anchors:
  - `watching` / `ongoing` (weight **2**)
  - `completed` / `finished` (weight **1**)
  - `planned` (weight **0.5**)
  - Favorites multiply that title’s weight by **1.5**
- Soft negatives: `dropped` titles — subtract category Jaccard × **4** from candidate score
- Catalog entries (`categories`, `translations`, `animeType`, `completion`, `rating`, `rating_count`, `year`) keyed by URL
- Optional: `similar_cache` rows from history titles
- Exclusions: any URL already tracked **or** listed in `recommendation_hidden`

## Scoring

For each catalog candidate **C** and each positive anchor **H** (joined to catalog when possible):

| Signal | Contribution |
|---|---|
| Category Jaccard \|C∩H\| / \|C∪H\| | × 10 × sourceWeight |
| Shared translation teams (count) | × 3 × sourceWeight each (cap 3) |
| Same `animeType` | × 1 × sourceWeight |
| Completion match with H’s completion | × 0.5 × sourceWeight |

Then apply global adjustments:

| Adjustment | Contribution |
|---|---|
| Catalog rating | `+ min(2, (rating/10) * log10(rating_count+1))` when both present |
| Year proximity | `+0.4` if candidate year within ±5 of any positive anchor year |
| Dropped penalty | `− jaccard(C, dropped) * 4` summed over dropped titles with genres |

`score(C)` floors at 0 after penalties; drop candidates with score ≤ 0.

Optional: add +4 (watching source) / +3 (other positive) per «Схоже» link from `similar_cache`.

## Ranking & diversity

1. Sort by score desc, name asc  
2. Soft diversity: while building the top **N** (default 40), skip a candidate if its primary category already has **8** picks (unless fewer than N filled after a full pass — then fill without the cap)  
3. Reason string: `Схоже на «A» · спільні: … · переклад: … · рейтинг X.Y` (omit empty parts)

## UI (Для вас)

- Cold-start hint when watching+completed+planned &lt; 3
- Client filters: Усі / Онґоїнґ, genre chips, type chips
- Card primary tap: add + open watch
- **У планую**: add with status `planned`, no player
- **Не цікавить**: insert into `recommendation_hidden`, hide from future runs

## Out of scope

- Fixing Cloudflare for detail fetch  
- Embeddings / remote ML  
- Personal star ratings
