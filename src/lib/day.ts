/** Local calendar day, e.g. "2026-12-28". */
export function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Same time `days` later on the calendar (safe across clock changes, unlike adding 24 h). */
function shiftDays(ms: number, days: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** «Сьогодні» / «Вчора» / «Завтра», else «Середа, 23 грудня» (with the year when it differs). */
export function dayTitle(ms: number, now: number): string {
  const key = localDayKey(ms);
  if (key === localDayKey(now)) return 'Сьогодні';
  if (key === localDayKey(shiftDays(now, -1))) return 'Вчора';
  if (key === localDayKey(shiftDays(now, 1))) return 'Завтра';
  const date = new Date(ms);
  const s = date.toLocaleDateString('uk-UA', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
