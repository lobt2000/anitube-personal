/** What the player shows when the AniTube page itself fails to load. */
export type LoadErrorInfo = { title: string; detail: string };

export function describeHttpError(status: number): LoadErrorInfo {
  if (status === 429) {
    return {
      title: 'AniTube тимчасово обмежив запити',
      detail:
        'Cloudflare блокує надто часті запити приблизно на 10 секунд (HTTP 429). Зачекайте трохи й спробуйте ще.',
    };
  }
  if (status >= 500) {
    return {
      title: `Сайт AniTube не відповідає (HTTP ${status})`,
      detail: 'Схоже, проблема на боці сайту. Спробуйте трохи пізніше.',
    };
  }
  return {
    title: `Сторінку не відкрито (HTTP ${status})`,
    detail: 'Сайт відповів помилкою. Спробуйте ще раз.',
  };
}

export function describeNetworkError(description: string | undefined): LoadErrorInfo {
  return {
    title: 'Немає зв’язку з AniTube',
    detail: description?.trim() || 'Перевірте інтернет і спробуйте ще раз.',
  };
}
