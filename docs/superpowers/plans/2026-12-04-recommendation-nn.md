# Catalog NN Recommendations Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** Replace bag-of-genres scoring with title-vs-title catalog similarity for For You.

**Architecture:** Pure scoring helpers over catalog fields; `buildRecommendations` aggregates, applies optional similar boost, then diversity-limited top-N.

**Tech Stack:** TypeScript, existing SQLite catalog + titles tables.

## Global Constraints

- Watching weight 2, completed weight 1
- Soft max 8 per primary genre in top 40
- Схоже is optional boost only

---

### Task 1: Rewrite `recommendations.ts` scoring

- [ ] Implement Jaccard + translation/type/completion similarity
- [ ] Aggregate reasons from top contributing history titles
- [ ] Keep similar_cache boost
- [ ] Apply diversity pass

### Task 2: For You copy

- [ ] Update hint text for catalog NN

### Task 3: Verify

- [ ] `npx tsc --noEmit`
- [ ] Lint changed files
