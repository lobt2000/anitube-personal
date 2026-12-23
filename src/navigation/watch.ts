import { router } from 'expo-router';

export type WatchTarget = { titleId: number | null; url: string; name: string };

/** Open the in-app player route above the tabs. */
export function openWatch(target: WatchTarget): void {
  router.push({
    pathname: '/watch',
    params: {
      url: target.url,
      name: target.name,
      ...(target.titleId != null ? { titleId: String(target.titleId) } : {}),
    },
  });
}
