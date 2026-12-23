export type PendingDeletes = {
  schedule(id: number): void;
  cancel(id: number): boolean;
  flushAll(): Promise<void>;
  isPending(id: number): boolean;
};

/** Delayed deletes: each id commits after delayMs unless cancelled or flushed first. */
export function createPendingDeletes(
  commit: (id: number) => Promise<void>,
  delayMs: number,
): PendingDeletes {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();

  const run = async (id: number) => {
    if (!timers.has(id)) return;
    clearTimer(id);
    await commit(id);
  };

  const clearTimer = (id: number) => {
    const timer = timers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(id);
  };

  return {
    schedule(id) {
      clearTimer(id);
      const timer = setTimeout(() => {
        timers.delete(id);
        void commit(id);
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
      for (const id of ids) {
        await run(id);
      }
    },
    isPending(id) {
      return timers.has(id);
    },
  };
}
