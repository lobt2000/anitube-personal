/**
 * Serialized, rate-limited fetch with Retry-After aware backoff and a hard
 * per-request timeout. One instance per remote host (AniTube, AniHub) so each
 * host keeps its own request gap and backoff window.
 */

export type ThrottledFetcherOptions = {
  /** Minimum gap between request starts (ms). */
  minGapMs: number;
  /** Retries after the first attempt for 429/503/network errors. */
  maxRetries?: number;
  /** Abort a single attempt after this long (ms). */
  timeoutMs?: number;
  /** Default headers merged into every request. */
  headers?: Record<string, string>;
  /** Awaited before each request starts; requests queued behind it wait too. */
  waitBeforeRequest?: () => Promise<void>;
};

/** Per-request options; GET without a body by default. */
export type ThrottledRequest = {
  method?: 'GET' | 'POST';
  body?: string;
  /** Merged over the fetcher's default headers. */
  headers?: Record<string, string>;
};

const MAX_RETRY_AFTER_MS = 30_000;
const MAX_EXP_BACKOFF_MS = 12_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const asInt = Number(header);
    if (Number.isFinite(asInt) && asInt >= 0) return Math.min(asInt * 1000, MAX_RETRY_AFTER_MS);
    const asDate = Date.parse(header);
    if (Number.isFinite(asDate)) {
      return Math.min(Math.max(0, asDate - Date.now()), MAX_RETRY_AFTER_MS);
    }
  }
  return Math.min(1000 * 2 ** attempt, MAX_EXP_BACKOFF_MS);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503;
}

export function createThrottledFetcher(options: ThrottledFetcherOptions) {
  const maxRetries = options.maxRetries ?? 3;
  const timeoutMs = options.timeoutMs ?? 20_000;

  let lastRequestAt = 0;
  let backoffUntil = 0;
  let chain: Promise<void> = Promise.resolve();

  /** Queue behind previous requests so the gap holds across concurrent callers. */
  function waitForSlot(): Promise<void> {
    const run = async () => {
      await options.waitBeforeRequest?.();
      const now = Date.now();
      const waitMs = Math.max(0, backoffUntil - now, lastRequestAt + options.minGapMs - now);
      if (waitMs > 0) await sleep(waitMs);
      lastRequestAt = Date.now();
    };
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  }

  async function attempt(
    url: string,
    headers: Record<string, string>,
    request: ThrottledRequest,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method: request.method ?? 'GET',
        body: request.body,
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`timeout after ${timeoutMs}ms for ${url}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Resolves with an OK response or throws `HTTP <status> for <url>`. */
  return async function throttledFetch(
    url: string,
    request: ThrottledRequest = {},
  ): Promise<Response> {
    const headers = { ...options.headers, ...request.headers };
    let lastError: unknown = null;

    for (let i = 0; i <= maxRetries; i++) {
      await waitForSlot();
      let response: Response;
      try {
        response = await attempt(url, headers, request);
      } catch (error) {
        // Network failure / timeout: retry once only, so an offline device
        // fails fast instead of backing off on every title.
        lastError = error;
        if (i >= 1) break;
        continue;
      }

      if (isRetryableStatus(response.status)) {
        backoffUntil = Date.now() + parseRetryAfterMs(response.headers.get('Retry-After'), i);
        lastError = new Error(`HTTP ${response.status} for ${url}`);
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return response;
    }

    throw lastError instanceof Error ? lastError : new Error(`request failed for ${url}`);
  };
}
