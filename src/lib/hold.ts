/** A counted pause: `whenFree` waits while any holder is active. */
export function createHold() {
  let holders = 0;
  let waiters: (() => void)[] = [];

  return {
    /** Start holding; call the returned function once to let go. */
    acquire(): () => void {
      holders += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders -= 1;
        if (holders === 0) {
          const ready = waiters;
          waiters = [];
          ready.forEach((resolve) => resolve());
        }
      };
    },
    whenFree(): Promise<void> {
      if (holders === 0) return Promise.resolve();
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}
