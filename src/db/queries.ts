/** SQL shared by the app and its tests (no RN imports, so tests run it on plain SQLite). */

/** «Продовжити»: in the watching list, with released episodes left, and already started or NEW. */
export const CONTINUE_WHERE = `status = 'watching'
       AND episodes_current > watched_episode
       AND (watched_episode > 0 OR last_opened_at IS NOT NULL OR has_unread = 1)`;

/** One row per title: its latest open (one pass, not a subquery per row). Takes the limit. */
export const HISTORY_SQL = `SELECT t.*, h.at AS opened_at
     FROM (
       SELECT title_id, at, id, ROW_NUMBER() OVER (
         PARTITION BY title_id ORDER BY datetime(at) DESC, id DESC
       ) AS rn
       FROM history
     ) h
     JOIN titles t ON t.id = h.title_id
     WHERE h.rn = 1
     ORDER BY datetime(h.at) DESC, h.id DESC
     LIMIT ?`;

/** Titles behind every list filter; the column names are the filter keys. */
export const FILTER_COUNTS_SQL = `SELECT
       COUNT(*) AS "all",
       COALESCE(SUM(status = 'watching'), 0) AS watching,
       COALESCE(SUM(status = 'planned'), 0) AS planned,
       COALESCE(SUM(status = 'completed'), 0) AS completed,
       COALESCE(SUM(status = 'on_hold'), 0) AS on_hold,
       COALESCE(SUM(status = 'dropped'), 0) AS dropped,
       COALESCE(SUM(is_favorite = 1), 0) AS favorites,
       COALESCE(SUM(${CONTINUE_WHERE}), 0) AS "continue"
     FROM titles`;

/**
 * One-time repair. Lists imported up to 1.2.0 had no episode counts (stored as 0), so the
 * first check took every episode for a new one. Such titles were never seen with a count
 * (`last_seen_episodes` = 0) and are finished or got their count right after the import.
 */
export const FALSE_NEW_KEY = 'false_new_cleared_v1';
export const CLEAR_FALSE_NEW_SQL = `UPDATE titles
     SET has_unread = 0, last_seen_episodes = episodes_current, last_episode_at = NULL
     WHERE has_unread = 1 AND last_seen_episodes = 0 AND episodes_current > 1
       AND dub_episodes = 0
       AND (episodes_current >= episodes_total
         OR julianday(last_episode_at) - julianday(created_at) < 2)
       AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '${FALSE_NEW_KEY}')`;

/** Put removed history rows back, given as one JSON array. */
export const RESTORE_HISTORY_SQL = `INSERT OR IGNORE INTO history (id, title_id, event, at, note)
     SELECT json_extract(value, '$.id'), json_extract(value, '$.title_id'),
            json_extract(value, '$.event'), json_extract(value, '$.at'),
            json_extract(value, '$.note')
     FROM json_each(?)`;
