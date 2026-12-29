import { getDb } from './connection';

export async function hideRecommendation(
  url: string,
  name?: string | null,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO recommendation_hidden (anitube_url, name, hidden_at)
     VALUES (?, ?, ?)
     ON CONFLICT(anitube_url) DO UPDATE SET
       name = COALESCE(excluded.name, recommendation_hidden.name),
       hidden_at = excluded.hidden_at`,
    [url, name ?? null, new Date().toISOString()],
  );
}

/** Undo hideRecommendation, including the «not interested» signal it left for the scoring. */
export async function unhideRecommendation(url: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM recommendation_hidden WHERE anitube_url = ?', [url]);
  await db.runAsync('DELETE FROM rec_feedback WHERE anitube_url = ? AND label = 0', [url]);
}

export async function countHiddenRecommendations(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) AS count FROM recommendation_hidden',
  );
  return row?.count ?? 0;
}

export type HiddenRecommendation = {
  url: string;
  name: string;
  poster_url: string | null;
  hidden_at: string;
};

export async function listHiddenRecommendations(): Promise<HiddenRecommendation[]> {
  const db = await getDb();
  return db.getAllAsync<HiddenRecommendation>(
    `SELECT h.anitube_url AS url, COALESCE(h.name, c.name, h.anitube_url) AS name,
            c.poster_url, h.hidden_at
     FROM recommendation_hidden h LEFT JOIN catalog c ON c.anitube_url = h.anitube_url
     ORDER BY h.hidden_at DESC`,
  );
}

export async function listHiddenRecommendationUrls(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ anitube_url: string }>(
    'SELECT anitube_url FROM recommendation_hidden',
  );
  return new Set(rows.map((r) => r.anitube_url));
}
