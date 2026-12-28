/** Backup JSON format + validation. Pure (no RN imports) for unit tests. */
import type { TitleStatus } from '../db/types';
import { parseLabels } from '../lib/tracks';

export const BACKUP_APP = 'anitube-personal';
export const BACKUP_VERSION = 1;

export type BackupTitle = {
  url: string;
  name: string;
  posterUrl: string | null;
  status: TitleStatus;
  favorite: boolean;
  episodesCurrent: number;
  episodesTotal: number | null;
  watchedEpisode: number;
  notifyMuted: boolean;
  genres: string[];
  /** Dub and player last watched (tab labels); older backups have none. */
  track: string[] | null;
};

export type BackupFile = {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  username: string | null;
  titles: BackupTitle[];
  history: { url: string; event: 'opened' | 'watched'; at: string; note: string | null }[];
  hidden: { url: string; name: string | null; hiddenAt: string }[];
};

const STATUSES = new Set<TitleStatus>(['watching', 'planned', 'completed', 'on_hold', 'dropped']);

/** Old backups may carry the legacy names; the app only stores the current ones. */
function backupStatus(raw: unknown): TitleStatus {
  if (raw === 'ongoing') return 'watching';
  if (raw === 'finished') return 'completed';
  return STATUSES.has(raw as TitleStatus) ? (raw as TitleStatus) : 'watching';
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const isAniTubeUrl = (u: string) => /^https?:\/\/(www\.)?anitube\.in\.ua\//i.test(u);

/** Parse + sanitize an untrusted backup. Throws a user-readable error. */
export function parseBackup(text: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Файл не є JSON');
  }
  const o = raw as Record<string, unknown>;
  if (!o || o.app !== BACKUP_APP) throw new Error('Це не резервна копія AniTube Personal');
  if (num(o.version, 0) > BACKUP_VERSION) {
    throw new Error('Копія створена новішою версією застосунку');
  }

  const titles: BackupTitle[] = [];
  for (const t of Array.isArray(o.titles) ? o.titles : []) {
    const r = t as Record<string, unknown>;
    const url = str(r.url);
    const name = str(r.name);
    if (!url || !name || !isAniTubeUrl(url)) continue;
    titles.push({
      url,
      name,
      posterUrl: str(r.posterUrl),
      status: backupStatus(r.status),
      favorite: r.favorite === true,
      episodesCurrent: Math.max(0, num(r.episodesCurrent, 0)),
      episodesTotal: typeof r.episodesTotal === 'number' ? r.episodesTotal : null,
      watchedEpisode: Math.max(0, num(r.watchedEpisode, 0)),
      notifyMuted: r.notifyMuted === true,
      genres: Array.isArray(r.genres) ? r.genres.filter((g) => typeof g === 'string') : [],
      track: parseLabels(JSON.stringify(r.track ?? null)),
    });
  }

  const history: BackupFile['history'] = [];
  for (const h of Array.isArray(o.history) ? o.history : []) {
    const r = h as Record<string, unknown>;
    const url = str(r.url);
    const at = str(r.at);
    if (!url || !at || !Number.isFinite(Date.parse(at))) continue;
    history.push({
      url,
      event: r.event === 'watched' ? 'watched' : 'opened',
      at,
      note: str(r.note),
    });
  }

  const hidden: BackupFile['hidden'] = [];
  for (const h of Array.isArray(o.hidden) ? o.hidden : []) {
    const r = h as Record<string, unknown>;
    const url = str(r.url);
    if (!url) continue;
    hidden.push({ url, name: str(r.name), hiddenAt: str(r.hiddenAt) ?? new Date().toISOString() });
  }

  return {
    app: BACKUP_APP,
    version: num(o.version, BACKUP_VERSION),
    exportedAt: str(o.exportedAt) ?? '',
    username: str(o.username),
    titles,
    history,
    hidden,
  };
}

export function backupFileName(now = new Date()): string {
  const d = now.toISOString().slice(0, 10);
  return `anitube-backup-${d}.json`;
}
