/** Speeds all of AniTube's players have. */
export const SPEEDS = [1, 1.25, 1.5, 2] as const;

export function parseSpeed(raw: string | null): number {
  const speed = Number(raw);
  return SPEEDS.some((s) => s === speed) ? speed : 1;
}

export const speedLabel = (speed: number) => `${speed}×`;

/** Length of a usual opening. */
export const OPENING_SECONDS = 85;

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
