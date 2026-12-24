import { compareUk } from '../lib/collate';
import type { CatalogEntry } from '../db/types';

export type WikiFiles = Record<string, string>;

function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'other';
}

function titleLine(e: CatalogEntry): string {
  const eps =
    e.episodesTotal != null
      ? `${e.episodesCurrent}/${e.episodesTotal}`
      : String(e.episodesCurrent);
  const cats = e.categories.length ? e.categories.join(', ') : '—';
  const tr = e.translations.length ? e.translations.join(', ') : '—';
  const year = e.year != null ? String(e.year) : '?';
  return `- [${e.name}](${e.url}) · ${year} · ${eps} · ${e.completion} · ${cats} · переклад: ${tr}`;
}

/** Buckets keep the input order, so sort `entries` first (buildWikiFiles does). */
function groupBy(
  entries: CatalogEntry[],
  keyFn: (e: CatalogEntry) => string[],
): Map<string, CatalogEntry[]> {
  const map = new Map<string, CatalogEntry[]>();
  for (const e of entries) {
    const keys = keyFn(e);
    const list = keys.length ? keys : ['(невідомо)'];
    for (const key of list) {
      const arr = map.get(key) ?? [];
      arr.push(e);
      map.set(key, arr);
    }
  }
  return map;
}

/** Build LLM-facing Markdown wiki from catalog entries. */
export function buildWikiFiles(entries: CatalogEntry[]): WikiFiles {
  const files: WikiFiles = {};
  const sorted = [...entries].sort((a, b) => compareUk(a.name, b.name));

  const byCategory = groupBy(sorted, (e) => e.categories);
  const byTranslation = groupBy(sorted, (e) => e.translations);
  const byStatus = groupBy(sorted, (e) => [e.completion]);

  const complete = sorted.filter((e) => e.completion === 'complete').length;
  const ongoing = sorted.filter((e) => e.completion === 'ongoing').length;
  const unknown = sorted.filter((e) => e.completion === 'unknown').length;

  files['_index.md'] = `# AniTube catalog wiki

Generated for LLM / recommendation context. Source: anitube.in.ua list pages.

## Stats

- Titles: **${sorted.length}**
- Complete: **${complete}**
- Ongoing: **${ongoing}**
- Unknown: **${unknown}**
- Categories: **${byCategory.size}**
- Translation teams: **${byTranslation.size}**

## How to use

1. User taste comes from app lists **Переглядаю** (watching) and **Переглянуто** (completed).
2. Prefer candidates sharing categories and translation teams with those lists.
3. Facet files:
   - \`by-category/<slug>.md\`
   - \`by-translation/<slug>.md\`
   - \`by-status/complete.md\`, \`ongoing.md\`, \`unknown.md\`
4. Full dump: \`catalog.jsonl\` (one JSON object per line).

## Category index

${[...byCategory.keys()]
  .sort(compareUk)
  .map((k) => `- [${k}](by-category/${slugify(k)}.md) (${byCategory.get(k)!.length})`)
  .join('\n')}

## Translation index

${[...byTranslation.keys()]
  .sort(compareUk)
  .map((k) => `- [${k}](by-translation/${slugify(k)}.md) (${byTranslation.get(k)!.length})`)
  .join('\n')}
`;

  for (const [key, list] of byCategory) {
    files[`by-category/${slugify(key)}.md`] = `# Category: ${key}

Titles: ${list.length}

${list.map(titleLine).join('\n')}
`;
  }

  for (const [key, list] of byTranslation) {
    files[`by-translation/${slugify(key)}.md`] = `# Translation: ${key}

Titles: ${list.length}

${list.map(titleLine).join('\n')}
`;
  }

  for (const status of ['complete', 'ongoing', 'unknown'] as const) {
    const list = byStatus.get(status) ?? [];
    files[`by-status/${status}.md`] = `# Status: ${status}

Titles: ${list.length}

${list.map(titleLine).join('\n')}
`;
  }

  return files;
}

export function parseCatalogJsonl(text: string): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as CatalogEntry);
    } catch {
      // skip bad lines
    }
  }
  return out;
}
