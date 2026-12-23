export type PendingDeletes = {
  schedule(id: number): void;
  cancel(id: number): boolean;
  flushAll(): Promise<void>;
  isPending(id: number): boolean;
};

/**
 * Delayed deletes: each id commits after delayMs unless cancelled or flushed first.
 * A failed commit drops that id from pending and never surfaces as an unhandled rejection.
 */
export function createPendingDeletes(
  commit: (id: number) => Promise<void>,
  delayMs: number,
): PendingDeletes {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();

  const clearTimer = (id: number) => {
    const timer = timers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(id);
  };

  const attempt = (id: number): Promise<void> =>
    commit(id).catch(() => {
      // Failed commit: the id is already out of pending; nothing else to do.
    });

  return {
    schedule(id) {
      clearTimer(id);
      const timer = setTimeout(() => {
        timers.delete(id);
        void attempt(id);
      }, delayMs);
      timers.set(id, timer);
    },
    cancel(id) {
      if (!timers.has(id)) return false;
      clearTimer(id);
      return true;
    },
    async flushAll() {
      const ids = [...timers.keys()];
      for (const id of ids) clearTimer(id);
      await Promise.allSettled(ids.map((id) => attempt(id)));
    },
    isPending(id) {
      return timers.has(id);
    },
  };
}
