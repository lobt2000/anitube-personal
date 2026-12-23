import assert from 'node:assert/strict';
import {
  DEFAULT_LIST_SORT,
  LIST_SORT_LABELS,
  orderByFor,
  parseListSort,
} from '../src/lib/listSort';

assert.equal(orderByFor('new_first'), 'has_unread DESC, datetime(last_checked_at) DESC, name ASC');
assert.equal(
  orderByFor('recent_episode'),
  'last_episode_at IS NULL, datetime(last_episode_at) DESC, datetime(created_at) DESC',
);
assert.equal(orderByFor('name'), 'name COLLATE NOCASE ASC');
assert.equal(orderByFor('added'), 'datetime(created_at) DESC');

assert.equal(DEFAULT_LIST_SORT, 'new_first');
assert.equal(parseListSort(null), 'new_first');
assert.equal(parseListSort('bogus'), 'new_first');
assert.equal(parseListSort('name'), 'name');
assert.equal(parseListSort('recent_episode'), 'recent_episode');

assert.equal(LIST_SORT_LABELS.new_first, 'Нові серії спершу');
assert.equal(LIST_SORT_LABELS.recent_episode, 'Нещодавно оновлені');
assert.equal(LIST_SORT_LABELS.name, 'За назвою');
assert.equal(LIST_SORT_LABELS.added, 'Нещодавно додані');
