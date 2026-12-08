# Final branch review fixes

## Summary

- Invalidated the recommendation cache after a background AniHub mapping batch creates at least one mapping. The batch remains fire-and-forget and does not delay first paint.
- Canonicalized AniTube and AniHub type values before disambiguation: `ТБ`/`TB`/`tv`, `Повнометражне`/`movie`, `Короткометражне`/`movie`, and `ТБ-спешл`/`special`; `OVA` and `ONA` continue to normalize to lowercase.
- Added a regression assertion proving a `ТБ` hint selects an AniHub `tv` candidate.
- Checked `src/db/types.ts`; its final newline is already present, so no content change was needed.

## Verification

- `npx --yes tsx scripts/test-anihub-match.ts` — passed.
- `npx tsc --noEmit` — passed.
- Targeted ESLint on touched files — passed with no errors; only the existing `ForYouScreen` hook dependency warning was reported.
- `git diff --check` — passed.
