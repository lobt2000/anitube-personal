# Task 2 Review: Pure match helpers + assert script

## Verdicts

- **Spec: ✅**
- **Quality: Approved**

## Findings

No blocking findings.

## Spec review

- The diff is limited to the two files required by Task 2: `src/anihub/match.ts` and `scripts/test-anihub-match.ts`.
- `normalizeTitle` performs the specified Unicode normalization, case folding, punctuation handling, whitespace collapsing, and trimming.
- `pickConfidentMatch` only accepts exact normalized matches against the Ukrainian, original, or English candidate titles.
- A single exact hit is returned with `exact` confidence.
- Multiple exact hits remain unresolved unless year and/or normalized type uniquely identifies one candidate; successful disambiguation is returned with `disambiguated` confidence.
- Empty, unmatched, conflicting, or still-ambiguous inputs return `null`.
- The required assertion script is present and uses no added npm dependency.
- No HTTP client or unrelated AniHub behavior was introduced.

## Quality review

The implementation is small, pure, typed, and conservative. Helper extraction keeps normalization and exact-hit selection readable, and the control flow avoids low-confidence fallback matching. Type normalization handles surrounding whitespace and case without broadening the title-match rule.

The assertion script covers normalization, a unique exact match, no match, unresolved ambiguity, and year disambiguation. Type-only and combined year/type cases are not asserted, but the corresponding implementation is direct and matches the prescribed algorithm, so this is not blocking for the task-scoped gate.

The report notes that repository-wide TypeScript checking cannot resolve `node:assert/strict` because the Expo project intentionally has no Node typings. Under this task's explicit constraints—use the prescribed `tsx` assertion script and add no npm dependencies—that is a known harness limitation rather than a defect in `match.ts`.

## Verification

- `git diff --name-status 0ac9f17a1a0d897b2a6f5647a05825ae718ed643 422c35a`: only the two expected added files.
- `git diff --check 0ac9f17a1a0d897b2a6f5647a05825ae718ed643 422c35a`: passed.
- `npx --yes tsx scripts/test-anihub-match.ts`: passed with `anihub match tests passed`.
