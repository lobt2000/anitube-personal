/** Text for an alert or a stored error, whatever was thrown. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A failed AniTube request in plain words, for a line on screen. */
export function describeSiteError(message: string): string {
  const http = message.match(/^HTTP (\d+)/);
  if (http) {
    const code = http[1];
    if (code === '403' || code === '429' || code === '503') {
      return `AniTube заблокував запит (HTTP ${code})`;
    }
    return `сторінка недоступна (HTTP ${code})`;
  }
  if (/Could not parse anime title/i.test(message)) {
    return 'сторінку відкрито, але назву не вдалося прочитати';
  }
  if (/network request failed|failed to fetch|network error|timeout|aborted/i.test(message)) {
    return 'немає зв’язку з AniTube';
  }
  return message.length > 90 ? `${message.slice(0, 90)}…` : message;
}
