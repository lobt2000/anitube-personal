import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import {
  SCRAPE_JS,
  buildImportQueue,
  isTitleItem,
  notePageCount,
  pageFromPath,
  shouldContinue,
} from '../anitube/importScrape';
import type {
  ImportJob,
  ImportPhase,
  ScrapeMessage,
  ScrapedPage,
} from '../anitube/importScrape';
import {
  isLoggedInHtml,
  listPageUrl,
  normalizeUsername,
  usernameFromUrl,
} from '../anitube/lists';
import { MIN_REQUEST_GAP_MS, SITE_ORIGIN, USER_AGENT } from '../anitube/constants';
import { holdSiteRequests } from '../anitube/fetch';
import { getUsername, saveUsername } from '../db/settings';
import { upsertFromListItem } from '../db/titles';
import { isWebPage } from '../lib/webLinks';
import { colors, spacing } from '../theme';

/** Tries to open the right page of a list before giving the list up. */
const MAX_WRONG_PAGE_RETRIES = 3;

/** AniTube blocks for 10 s after too many requests. */
const BLOCKED_RETRY_MS = 11_000;

/** onShouldStartLoadWithRequest decides instead (see isWebPage). */
const ANY_ORIGIN = ['*'];

function parseMessage(raw: string): ScrapeMessage | null {
  try {
    return JSON.parse(raw) as ScrapeMessage;
  } catch {
    return null;
  }
}

/** Save the page's titles in the job's list. Returns how many, and how many are new to it. */
async function savePage(
  job: ImportJob,
  page: ScrapedPage,
): Promise<{ added: number; newOnPage: number }> {
  const seenBefore = job.seenUrls.size;
  let added = 0;
  for (const item of page.items ?? []) {
    if (!isTitleItem(item)) continue;
    job.seenUrls.add(item.url);
    await upsertFromListItem(item, job.status, job.favorite);
    added += 1;
  }
  return { added, newOnPage: job.seenUrls.size - seenBefore };
}

/**
 * AniTube list import: login + list scraping in a WebView.
 * Render `webView` while it is non-null (phase 'login' | 'importing').
 */
export function useListImport(options?: { onFinished?: (imported: number) => void }) {
  const [username, setUsername] = useState('');
  const [phase, setPhase] = useState<ImportPhase>('idle');
  const [statusText, setStatusText] = useState<string | null>(null);
  const [imported, setImported] = useState(0);
  const [webUri, setWebUri] = useState(`${SITE_ORIGIN}/`);
  const [webKey, setWebKey] = useState(0);
  const [lastDebug, setLastDebug] = useState<string | null>(null);

  const jobsRef = useRef<ImportJob[]>([]);
  const webRef = useRef<InstanceType<typeof WebView> | null>(null);
  const busyRef = useRef(false);
  const importedRef = useRef(0);
  const phaseRef = useRef<ImportPhase>('idle');
  const usernameRef = useRef('');
  /** AniTube answered with an error: the page that is open is not the list. */
  const blockedRef = useRef(false);
  /** Lists given up because AniTube did not show them. */
  const failedRef = useRef<string[]>([]);

  useEffect(() => {
    void getUsername()
      .then((v) => {
        if (v) {
          setUsername(v);
          usernameRef.current = v;
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    usernameRef.current = username;
  }, [username]);

  // The import loads AniTube pages itself: the update scan waits, so together they
  // stay within one request per 2 s.
  useEffect(() => (phase === 'importing' ? holdSiteRequests() : undefined), [phase]);

  const onFinishedRef = useRef(options?.onFinished);

  useEffect(() => {
    onFinishedRef.current = options?.onFinished;
  }, [options?.onFinished]);

  /** The only way phase changes, so phaseRef is always current. */
  const setPhaseSafe = (p: ImportPhase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  /** Open the job's current page: in place, so the session stays warm, or in a new WebView. */
  const openPage = useCallback((job: ImportJob, remount: boolean) => {
    // Never append ?cachebust — AniTube/DLE often ignores or resets pagination.
    const url = listPageUrl(usernameRef.current, job.path, job.page);
    setWebUri(url);
    if (remount) setWebKey((k) => k + 1);
    else webRef.current?.injectJavaScript(`window.location.assign(${JSON.stringify(url)}); true;`);
  }, []);

  const startJob = useCallback(
    (job: ImportJob) => {
      setStatusText(`Імпорт: ${job.label} (стор. 1)…`);
      openPage(job, true);
    },
    [openPage],
  );

  const startLogin = () => {
    setPhaseSafe('login');
    setStatusText('Увійдіть у свій акаунт AniTube у вікні нижче…');
    setLastDebug(null);
    setWebUri(`${SITE_ORIGIN}/`);
    setWebKey((k) => k + 1);
  };

  const startImport = useCallback(() => {
    const user = normalizeUsername(username);
    if (!user) {
      Alert.alert('Потрібен нік', 'Вкажіть ваш логін AniTube (як у профілі /user/ІМʼЯ).');
      return;
    }
    void saveUsername(user).catch(() => undefined);
    usernameRef.current = user;
    setUsername(user);
    jobsRef.current = buildImportQueue(user);
    importedRef.current = 0;
    failedRef.current = [];
    setImported(0);
    busyRef.current = false;
    setPhaseSafe('importing');
    setLastDebug(null);
    startJob(jobsRef.current[0]);
  }, [username, startJob]);

  /** Close the AniTube window, saying why. Titles imported so far stay. */
  const stop = useCallback((why: string | null) => {
    const wasImporting = phaseRef.current === 'importing';
    jobsRef.current = [];
    setPhaseSafe('idle');
    setStatusText(
      wasImporting
        ? `${why ?? 'Імпорт зупинено.'} Імпортовано записів: ${importedRef.current}`
        : why,
    );
  }, []);
  const cancel = useCallback(() => stop(null), [stop]);

  // Back closes the window, as it does everywhere else.
  const windowOpen = phase === 'login' || phase === 'importing';
  // Not from another tab, where the import goes on.
  useFocusEffect(
    useCallback(() => {
      if (!windowOpen) return;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        cancel();
        return true;
      });
      return () => subscription.remove();
    }, [windowOpen, cancel]),
  );

  const advanceOrFinish = useCallback(() => {
    jobsRef.current.shift();
    const next = jobsRef.current[0];
    if (next) {
      startJob(next);
      return;
    }
    setPhaseSafe('done');
    const failed = failedRef.current;
    setStatusText(
      `Готово. Імпортовано записів: ${importedRef.current}` +
        (failed.length ? `. AniTube не показав: ${failed.join(', ')}. Спробуйте пізніше.` : ''),
    );
    onFinishedRef.current?.(importedRef.current);
  }, [startJob]);

  const onLoginPage = async (page: ScrapedPage) => {
    const probe = `${page.href || ''} ${page.title || ''}`;
    if (!page.loggedIn && !isLoggedInHtml(probe) && !page.mylists) return;
    const detected =
      (page.href && /\/mylists\//i.test(page.href) ? usernameFromUrl(page.href) : null) ??
      (page.profileHref ? usernameFromUrl(page.profileHref) : null);
    if (detected) {
      setUsername(detected);
      usernameRef.current = detected;
      await saveUsername(detected);
    }
    const who = usernameRef.current; // the detected nick, else the one typed
    setStatusText(
      who
        ? `Ви увійшли як ${who}. Натисніть «Імпортувати списки».`
        : 'Ви увійшли. Вкажіть нік і натисніть «Імпортувати списки».',
    );
    setPhaseSafe('idle');
  };

  /** The WebView stayed on another page: open the right one again, or give the list up. */
  const onWrongPage = (job: ImportJob, page: ScrapedPage, shown: number) => {
    job.wrongPageRetries += 1;
    setLastDebug(
      `${job.label}: очікували стор. ${job.page}, отримали ${shown} (спроба ${job.wrongPageRetries}) · ${page.href || ''}`,
    );
    if (job.wrongPageRetries <= MAX_WRONG_PAGE_RETRIES) {
      setStatusText(`Імпорт: ${job.label} — переходжу на стор. ${job.page}…`);
      if (blockedRef.current) {
        setTimeout(() => {
          if (phaseRef.current === 'importing' && jobsRef.current[0] === job) openPage(job, true);
        }, BLOCKED_RETRY_MS);
      } else {
        openPage(job, job.wrongPageRetries >= 2);
      }
    } else {
      failedRef.current.push(job.label);
      advanceOrFinish();
    }
  };

  const onListPage = async (job: ImportJob, page: ScrapedPage) => {
    const shown = pageFromPath(page.path || page.href, page.currentPage || 1);
    if (shown !== job.page || blockedRef.current) {
      onWrongPage(job, page, shown);
      return;
    }
    job.wrongPageRetries = 0;
    notePageCount(job, page);
    setLastDebug(
      `${job.label}: стор. ${job.page}/${job.maxPage}` +
        ` · на сторінці ${page.items?.length ?? 0}` +
        (job.totalCount ? ` · всього ~${job.totalCount}` : '') +
        (page.hasNext ? ' · Наступна' : '') +
        ` · унікальних ${job.seenUrls.size}` +
        ` · ${page.href || ''}`,
    );

    const { added, newOnPage } = await savePage(job, page);
    importedRef.current += added;
    setImported(importedRef.current);
    // Stopped (or started over) while this page was being saved.
    if (phaseRef.current !== 'importing' || jobsRef.current[0] !== job) return;

    if (shouldContinue(job, page, newOnPage)) {
      job.page += 1;
      setStatusText(
        `Імпорт: ${job.label} (стор. ${job.page}/${job.maxPage}` +
          (job.totalCount ? `, всього ~${job.totalCount}` : '') +
          `, зібрано ${job.seenUrls.size})…`,
      );
      openPage(job, false);
    } else {
      advanceOrFinish();
    }
  };

  const onMessage = async (event: WebViewMessageEvent) => {
    const message = parseMessage(event.nativeEvent.data);
    if (message?.type === 'error') {
      setStatusText(message.message ?? 'Помилка скрапінгу');
    } else if (message?.type === 'page' && phaseRef.current === 'login') {
      await onLoginPage(message).catch(() => undefined);
    } else if (message?.type === 'page' && phaseRef.current === 'importing') {
      const job = jobsRef.current[0];
      if (busyRef.current || !job) return;
      busyRef.current = true;
      try {
        await onListPage(job, message);
      } catch {
        stop('Не вдалося зберегти сторінку, імпорт зупинено.');
      } finally {
        setTimeout(() => {
          busyRef.current = false;
        }, 500);
      }
    }
  };

  const webView =
    phase === 'login' || phase === 'importing' ? (
      <WebView
        key={`wv-${webKey}`}
        ref={webRef}
        source={{ uri: webUri }}
        // The real WebView's User-Agent plus the app's signature.
        applicationNameForUserAgent={USER_AGENT}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={ANY_ORIGIN}
        onShouldStartLoadWithRequest={(request) => isWebPage(request.url)}
        onLoadStart={() => {
          blockedRef.current = false;
        }}
        onHttpError={({ nativeEvent: { statusCode } }) => {
          // 404 is a list the user does not have: empty, not blocked.
          blockedRef.current = statusCode === 403 || statusCode === 429 || statusCode >= 500;
        }}
        onError={(event) => {
          event.preventDefault();
          stop('Немає зв’язку з AniTube.');
        }}
        onLoadEnd={() => {
          setTimeout(() => {
            webRef.current?.injectJavaScript(SCRAPE_JS);
            // The scrape opens the next page, so this is also the gap between pages.
          }, MIN_REQUEST_GAP_MS);
        }}
        onMessage={(e) => {
          void onMessage(e);
        }}
        style={styles.web}
      />
    ) : null;

  return {
    username,
    setUsername,
    phase,
    statusText,
    imported,
    debug: lastDebug,
    startImport,
    startLogin,
    cancel,
    webView,
  };
}

const styles = StyleSheet.create({
  web: {
    flex: 1,
    marginTop: spacing.sm,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
});
