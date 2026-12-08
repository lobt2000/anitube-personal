import assert from 'node:assert/strict';
import {
  AIRING_REMINDER_DELAY_MS,
  prioritizeTitlesBySchedule,
  reminderCandidates,
  type TrackedAiring,
} from '../src/anihub/schedulePriority';
import type { AniHubAiringSlot, TitleRow } from '../src/db/types';

function title(partial: Partial<TitleRow> & { anitube_url: string; name: string }): TitleRow {
  return {
    id: partial.id ?? 1,
    anitube_url: partial.anitube_url,
    news_id: null,
    name: partial.name,
    poster_url: null,
    genres_json: '[]',
    episodes_current: 0,
    episodes_total: null,
    last_checked_at: null,
    last_notified_episodes: 0,
    last_seen_episodes: 0,
    status: 'watching',
    is_favorite: 0,
    has_unread: 0,
    created_at: new Date().toISOString(),
  };
}

function slot(
  partial: Partial<AniHubAiringSlot> & { id: number; anihubId: number },
): AniHubAiringSlot {
  return {
    id: partial.id,
    anihubId: partial.anihubId,
    episode: partial.episode ?? 1,
    airingAtMs: partial.airingAtMs ?? Date.now() + 3600_000,
    isUpcoming: partial.isUpcoming ?? true,
    titleUkrainian: null,
    titleOriginal: null,
  };
}

const now = Date.now();
const a = title({ id: 1, anitube_url: 'https://anitube.in.ua/a', name: 'Alpha' });
const b = title({ id: 2, anitube_url: 'https://anitube.in.ua/b', name: 'Beta' });
const c = title({ id: 3, anitube_url: 'https://anitube.in.ua/c', name: 'Gamma' });

const tracked: TrackedAiring[] = [
  {
    slot: slot({ id: 10, anihubId: 100, airingAtMs: now + 30 * 60 * 1000 }),
    anitubeUrl: b.anitube_url,
    titleName: b.name,
  },
];

const ordered = prioritizeTitlesBySchedule([a, b, c], tracked, now);
assert.equal(ordered[0].anitube_url, b.anitube_url);
assert.equal(ordered.length, 3);

const reminders = reminderCandidates(
  [
    {
      slot: slot({ id: 1, anihubId: 1, airingAtMs: now + 2 * 60 * 60 * 1000 }),
      anitubeUrl: a.anitube_url,
      titleName: a.name,
    },
    {
      slot: slot({ id: 2, anihubId: 2, airingAtMs: now - 10 * 24 * 60 * 60 * 1000 }),
      anitubeUrl: b.anitube_url,
      titleName: b.name,
    },
  ],
  now,
);
assert.equal(reminders.length, 1);
assert.equal(reminders[0].slot.id, 1);
assert.ok(AIRING_REMINDER_DELAY_MS > 0);

console.log('anihub schedule tests passed');
