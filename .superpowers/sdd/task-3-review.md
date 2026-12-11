# Task 3 Review: Throttled AniHub Client

## Verdicts

- **Spec: ✅**
- **Quality: Approved**

## Findings

No blocking findings.

## Spec review

- The commit adds only the required `src/anihub/client.ts`; no dependency or updater changes are included.
- `searchAnime`, `getAnime`, and `getSimilar` have the required exported signatures and endpoint construction.
- The client uses native `fetch` and the prescribed dedicated request-chain pattern, so AniHub requests do not share or delay the AniTube updater chain.
- Requests are serialized through slot allocation with the configured 1500 ms minimum gap, satisfying the task's ≤40 requests/minute policy.
- HTTP 429 and 503 responses use bounded `Retry-After` parsing or exponential fallback and retry at most three times.
- Empty searches avoid network work, successful payloads are mapped to `AniHubListItem`, invalid IDs are filtered, and non-success HTTP responses surface errors for the optional integration layer to catch.
- The implementation mirrors the Task 3 brief and `src/anitube/fetch.ts` request-chain style.

## Quality review

The implementation is focused, readable, and avoids unnecessary abstractions. The shared chain safely recovers from rejected slot operations, backoff is observed by subsequent slots, URL query text is encoded, and the conversion helper keeps response shaping in one place.

No task-specific test was required by the brief. The added file passes targeted ESLint. Repository-wide checks remain non-zero only for previously existing diagnostics outside `src/anihub/client.ts`.

## Verification

- `git diff --name-status 422c35a5db5de3a28b739a6054fc9fede62931b6..0668cf9`: only `src/anihub/client.ts` added.
- `git diff --check 422c35a5db5de3a28b739a6054fc9fede62931b6..0668cf9`: passed.
- `npx eslint src/anihub/client.ts`: passed.
- `npx tsc --noEmit`: blocked by the pre-existing `scripts/test-anihub-match.ts` missing Node type declarations; no diagnostic references Task 3.
- `npx expo lint`: blocked by three pre-existing errors and six warnings; no diagnostic references Task 3.
