const PREFIX = 'Перевірено ';

/** "Перевірено щойно" / "N хв тому" / "N год тому" / "N дн тому"; null for invalid dates. */
export function formatCheckedAgo(iso: string | null, nowMs: number): string | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  const diffSec = Math.floor((nowMs - then) / 1000);
  if (diffSec < 60) return `${PREFIX}щойно`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${PREFIX}${diffMin} хв тому`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${PREFIX}${diffHr} год тому`;
  return `${PREFIX}${Math.floor(diffHr / 24)} дн тому`;
}
