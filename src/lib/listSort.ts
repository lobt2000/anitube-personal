export type ListSort = 'new_first' | 'recent_episode' | 'name' | 'added';

export const DEFAULT_LIST_SORT: ListSort = 'new_first';

export const LIST_SORT_LABELS: Record<ListSort, string> = {
  new_first: 'Нові серії спершу',
  recent_episode: 'Нещодавно оновлені',
  name: 'За назвою',
  added: 'Нещодавно додані',
};

const SORTS: readonly ListSort[] = ['new_first', 'recent_episode', 'name', 'added'];

export function parseListSort(raw: string | null): ListSort {
  return (SORTS as readonly string[]).includes(raw ?? '') ? (raw as ListSort) : DEFAULT_LIST_SORT;
}

/** Returns the ORDER BY clause body (without the "ORDER BY" keyword). */
export function orderByFor(sort: ListSort): string {
  switch (sort) {
    case 'new_first':
      return 'has_unread DESC, datetime(last_checked_at) DESC, name ASC';
    case 'recent_episode':
      return 'last_episode_at IS NULL, datetime(last_episode_at) DESC, datetime(created_at) DESC';
    case 'name':
      return 'name COLLATE NOCASE ASC';
    case 'added':
      return 'datetime(created_at) DESC';
  }
}
