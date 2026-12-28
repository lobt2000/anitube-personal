import { useCallback, useEffect, useState } from 'react';

/** How long a toast stays, and with it how long its action can be taken. */
export const TOAST_MS = 5000;

export type Toast = {
  /** Identifies what the toast is about, so a late hide can't close a newer toast. */
  key: string;
  message: string;
  actionLabel: string;
  onAction(): void;
};

/** One toast at a time; a new one replaces the current one. */
export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => setToast((shown) => (shown === toast ? null : shown)),
      TOAST_MS,
    );
    return () => clearTimeout(timer);
  }, [toast]);

  const hide = useCallback((key: string) => {
    setToast((shown) => (shown?.key === key ? null : shown));
  }, []);

  return { toast, show: setToast as (toast: Toast) => void, hide };
}
