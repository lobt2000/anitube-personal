/**
 * Run `task` once and share its result with everyone who asks, also while it is still
 * running. A failure is not kept: the next call tries again.
 */
export function retryable<T>(task: () => Promise<T>): () => Promise<T> {
  let shared: Promise<T> | null = null;
  return () => {
    if (!shared) {
      const run = task();
      shared = run;
      run.catch(() => {
        if (shared === run) shared = null;
      });
    }
    return shared;
  };
}
