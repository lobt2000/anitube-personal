import type { TitleStatus } from '../db/types';

/**
 * AniTube list for an app status, as the site's `status_id`
 * (the same codes as its MyLists payload, see parseMyListsPayload).
 */
export function siteStatusId(status: TitleStatus): string {
  switch (status) {
    case 'planned':
      return '2';
    case 'watching':
    case 'ongoing':
      return '3';
    case 'completed':
    case 'finished':
      return '4';
    case 'on_hold':
      return '5';
    case 'dropped':
      return '6';
  }
}

/** AniTube's "not logged in" reply ("Помилка: ви не авторизовані"). */
export function isAuthMessage(message: string): boolean {
  return /авториз/i.test(message);
}

export type MyListResult =
  | { ok: true }
  | { ok: false; reason: 'auth' | 'rejected'; message: string };

/**
 * Reply of `POST /mylists/`: `{"success":true}` or `{"success":false,"message":…}`.
 * Throws when the body is not the site's JSON (a Cloudflare page, say): retry later.
 */
export function parseMyListResponse(text: string): MyListResult {
  let data: { success?: unknown; message?: unknown };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`unexpected reply from AniTube: ${text.slice(0, 80)}`);
  }
  if (data.success === true) return { ok: true };
  const message = typeof data.message === 'string' ? data.message : 'AniTube відхилив зміну';
  return { ok: false, reason: isAuthMessage(message) ? 'auth' : 'rejected', message };
}
