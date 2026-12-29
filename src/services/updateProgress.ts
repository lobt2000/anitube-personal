/** Titles checked so far in the running scan. */
export type UpdateProgress = { done: number; total: number };

type Listener = (progress: UpdateProgress | null) => void;

let progress: UpdateProgress | null = null;
const listeners = new Set<Listener>();

export function emitUpdateProgress(next: UpdateProgress | null): void {
  progress = next;
  for (const listener of listeners) {
    try {
      listener(next);
    } catch {
      // A screen's listener must not break the scan.
    }
  }
}

/**
 * Follow the scan, whoever started it (app launch, pull-to-refresh, background).
 * The listener gets the current state right away, then null when the scan ends.
 */
export function subscribeUpdateProgress(listener: Listener): () => void {
  listeners.add(listener);
  listener(progress);
  return () => {
    listeners.delete(listener);
  };
}
