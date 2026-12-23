/** Pure Jikan response parsing (no RN imports, unit-tested). */
export type MalRecommendation = { malId: number; title: string; votes: number };

/** Parse a Jikan response defensively (shape checked against jikan-rest source). */
export function parseJikanRecommendations(json: unknown): MalRecommendation[] {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: MalRecommendation[] = [];
  for (const row of data) {
    const r = row as { entry?: { mal_id?: unknown; title?: unknown }; votes?: unknown };
    const malId = Number(r.entry?.mal_id);
    if (!Number.isFinite(malId)) continue;
    out.push({
      malId,
      title: typeof r.entry?.title === 'string' ? r.entry.title : '',
      votes: Number.isFinite(Number(r.votes)) ? Number(r.votes) : 0,
    });
  }
  return out;
}
