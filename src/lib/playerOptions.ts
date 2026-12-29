/** Speeds all of AniTube's players have. */
export const SPEEDS = [1, 1.25, 1.5, 2] as const;

export function parseSpeed(raw: string | null): number {
  const speed = Number(raw);
  return SPEEDS.some((s) => s === speed) ? speed : 1;
}

export const speedLabel = (speed: number) => `${speed}×`;

/** Length of a usual opening. */
export const OPENING_SECONDS = 85;

/** The ending starts about here: time to offer the next episode. */
const NEAR_END_SECONDS = 120;
/** The site's threshold for «watched»: a short episode is not offered to be left before it. */
const WATCHED_PART = 0.85;

export function isNearEnd(time: number, duration: number): boolean {
  return duration > 0 && duration - time <= NEAR_END_SECONDS && time / duration >= WATCHED_PART;
}

/** Sleep timer: off, minutes, or the end of the episode. */
export type SleepOption = 0 | 15 | 30 | 45 | 60 | 'episode';

export const SLEEP_OPTIONS: { value: SleepOption; label: string }[] = [
  { value: 0, label: 'Вимкнено' },
  { value: 'episode', label: 'До кінця серії' },
  { value: 15, label: '15 хвилин' },
  { value: 30, label: '30 хвилин' },
  { value: 45, label: '45 хвилин' },
  { value: 60, label: '1 година' },
];
