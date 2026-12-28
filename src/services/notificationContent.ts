export type UpdateNotice = {
  name: string;
  episodesCurrent: number;
  /** The new episode is in the dub the user watches. */
  dub?: { team: string; episodes: number };
};

/** One notice per title: a new episode and the user's dub of it may come in the same check. */
export function mergeNotices(
  updates: (UpdateNotice & { id: number })[],
  dubs: { id: number; name: string; team: string; episodes: number }[],
): UpdateNotice[] {
  const byId = new Map<number, UpdateNotice>(
    updates.map(({ id, name, episodesCurrent }) => [id, { name, episodesCurrent }]),
  );
  for (const { id, name, team, episodes } of dubs) {
    byId.set(id, {
      name,
      episodesCurrent: byId.get(id)?.episodesCurrent ?? episodes,
      dub: { team, episodes },
    });
  }
  return [...byId.values()];
}

function titlesWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'тайтл';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'тайтли';
  return 'тайтлів';
}

export function buildUpdateNotificationContent(
  updates: UpdateNotice[],
): { title: string; body: string; data: { count: number; names: string[] } } | null {
  if (updates.length === 0) return null;

  const names = updates.map((u) => u.name);

  if (updates.length === 1) {
    const only = updates[0];
    if (only.dub) {
      return {
        title: 'Нова серія у твоїй озвучці',
        body: `${only.name}: серія ${only.dub.episodes} · ${only.dub.team}`,
        data: { count: 1, names },
      };
    }
    return {
      title: 'Нова серія на AniTube',
      body: `${only.name}: зараз ${only.episodesCurrent}`,
      data: { count: 1, names },
    };
  }

  const preview = names.slice(0, 3).join(', ');
  const ellipsis = names.length > 3 ? '…' : '';
  const body = `${updates.length} ${titlesWord(updates.length)} оновлено · ${preview}${ellipsis}`;

  return {
    title: 'Нові серії на AniTube',
    body,
    data: { count: updates.length, names },
  };
}
