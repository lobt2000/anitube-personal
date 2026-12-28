import { LIST_DEFS } from '../anitube/lists';
import type { TitleStatus } from '../db/types';

export type ListFilter = TitleStatus | 'all' | 'favorites' | 'continue';

export const DEFAULT_LIST_FILTER: ListFilter = 'watching';

/** Chips over the list, in display order. */
export const LIST_FILTERS: { key: ListFilter; label: string }[] = [
  { key: 'continue', label: 'Продовжити' },
  ...LIST_DEFS.map((d) => ({ key: d.status, label: d.label })),
  { key: 'favorites', label: 'Улюблені' },
  { key: 'all', label: 'Усі' },
];

export function parseListFilter(raw: string | null): ListFilter {
  return LIST_FILTERS.find((f) => f.key === raw)?.key ?? DEFAULT_LIST_FILTER;
}
