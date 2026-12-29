import { getDb } from './connection';

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    [key],
  );
  return row?.value ?? null;
}

const USERNAME_SETTING = 'anitube_username';

/** The AniTube nick saved in Акаунт, as typed (null before the first save). */
export function getUsername(): Promise<string | null> {
  return getSetting(USERNAME_SETTING);
}

export function saveUsername(nick: string): Promise<void> {
  return setSetting(USERNAME_SETTING, nick);
}

/** ISO time of the last scan that checked at least one title (null before the first). */
export async function getLastUpdateCheckAt(): Promise<string | null> {
  return getSetting('last_update_check_at');
}
