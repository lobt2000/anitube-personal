# Task 2 Report: Pure match helpers + assert script

## Status

Implemented the exact Task 2 brief:

- Added `normalizeTitle`.
- Added exact-title candidate matching across Ukrainian, original, and English titles.
- Added ambiguity resolution by year and then normalized type.
- Added the required assertion script.
- No HTTP client or unrelated production behavior was added.

## TDD Evidence

### RED

Command:

```text
npx --yes tsx scripts/test-anihub-match.ts
```

Exit code: `1`

Output:

```text
Error: Cannot find module '../src/anihub/match'
Require stack:
- C:\at\.worktrees\anihub-metadata\scripts\test-anihub-match.ts
code: 'MODULE_NOT_FOUND'
Node.js v22.15.0
```

This was the expected failure because the production module did not yet exist.

### GREEN

Command:

```text
npx --yes tsx scripts/test-anihub-match.ts
```

Exit code: `0`

Output:

```text
anihub match tests passed
```

## Verification

- `git diff --check`: passed.
- `npx expo lint`: failed on existing repository issues outside Task 2 (3 errors and 6 warnings in pre-existing files).
- `npx tsc --noEmit`: failed because the exact brief-mandated assertion script imports `node:assert/strict`, while the project does not include Node type definitions.

## Self-review

- Compared both task files against the brief's exact code and values.
- Matching remains conservative: zero or unresolved multiple exact hits return `null`.
- Year mismatch returns `null`; type disambiguation is case- and whitespace-insensitive.
- Only `src/anihub/match.ts` and `scripts/test-anihub-match.ts` were committed.

## Commit

`422c35a feat(anihub): add confident title matching`

## Concerns

Repository-wide lint and typecheck are not clean for the reasons recorded above. The required Task 2 runtime assertion passes.
