import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import {
  FULL_PAGE_MIN,
  HARD_PAGE_CAP,
  PAGE_SIZE,
  SCRAPE_JS,
  buildImportQueue,
  pageFromPath,
} from '../anitube/importScrape';
import type { ImportJob, ImportPhase, ScrapedItem } from '../anitube/importScrape';
import {
  isLoggedInHtml,
  listPageUrl,
  normalizeUsername,
  usernameFromUrl,
} from '../anitube/lists';
import { MIN_REQUEST_GAP_MS, SITE_ORIGIN, USER_AGENT } from '../anitube/constants';
import { holdSiteRequests } from '../anitube/fetch';
import { getUsername, saveUsername, upsertFromListItem } from '../db/database';
import type { SearchResult } from '../db/types';
import { colors, spacing } from '../theme';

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
  const expectedPageRef = useRef(1);

  useEffect(() => {
    void getUsername().then((v) => {
      if (v) {
        setUsername(v);
        usernameRef.current = v;
      }
    });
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

  const loadListUrl = useCallback((url: string, page: number, remount: boolean) => {
    expectedPageRef.current = page;
    // Never append ?cachebust — AniTube/DLE often ignores or resets pagination.
    setWebUri(url);
    if (remount) {
      setWebKey((k) => k + 1);
    } else {
      // Prefer in-place navigation so cookies/session stay warm.
      const js = `window.location.assign(${JSON.stringify(url)}); true;`;
      webRef.current?.injectJavaScript(js);
    }
  }, []);

  const startLogin = () => {
    setPhaseSafe('login');
    setStatusText('Увійдіть у свій акаунт AniTube у вікні нижче…');
    setLastDebug(null);
    expectedPageRef.current = 1;
    setWebUri(`${SITE_ORIGIN}/`);
    setWebKey((k) => k + 1);
  };

  const startImport = useCallback(() => {
    const user = normalizeUsername(username);
    if (!user) {
      Alert.alert('Потрібен нік', 'Вкажіть ваш логін AniTube (як у профілі /user/ІМʼЯ).');
      return;
    }
    void saveUsername(user);
    usernameRef.current = user;
    setUsername(user);
    jobsRef.current = buildImportQueue(user).map((j) => ({
      ...j,
      seenUrls: new Set<string>(),
      maxPage: undefined,
      totalCount: undefined,
      wrongPageRetries: 0,
    }));
    importedRef.current = 0;
    setImported(0);
    busyRef.current = false;
    setPhaseSafe('importing');
    const first = jobsRef.current[0];
    if (!first) return;
    setStatusText(`Імпорт: ${first.label} (стор. 1)…`);
    setLastDebug(null);
    loadListUrl(listPageUrl(user, first.path, first.page), first.page, true);
  }, [username, loadListUrl]);

  /** Close the AniTube window. Titles imported so far stay. */
  const cancel = () => {
    const wasImporting = phaseRef.current === 'importing';
    jobsRef.current = [];
    setPhaseSafe('idle');
    setStatusText(wasImporting ? `Імпорт зупинено. Імпортовано записів: ${importedRef.current}` : null);
  };

  const advanceOrFinish = useCallback(() => {
    jobsRef.current.shift();
    const next = jobsRef.current[0];
    const user = normalizeUsername(usernameRef.current);
    if (!next) {
      setPhaseSafe('done');
      setStatusText(`Готово. Імпортовано записів: ${importedRef.current}`);
      onFinishedRef.current?.(importedRef.current);
      return;
    }
    setStatusText(`Імпорт: ${next.label} (стор. 1)…`);
    loadListUrl(listPageUrl(user, next.path, next.page), next.page, true);
  }, [loadListUrl]);

  const onMessage = async (event: WebViewMessageEvent) => {
    let data: {
      type: string;
      html?: string;
      href?: string;
      path?: string;
      title?: string;
      items?: ScrapedItem[];
      maxPage?: number;
      currentPage?: number;
      hasNext?: boolean;
      totalCount?: number | null;
      mylists?: string | null;
      profileHref?: string | null;
      loggedIn?: boolean;
      message?: string;
    };
    try {
      data = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }

    if (data.type === 'error') {
      setStatusText(data.message ?? 'Помилка скрапінгу');
      return;
    }

    if (data.type !== 'page') return;

    const currentPhase = phaseRef.current;

    if (currentPhase === 'login') {
      const htmlProbe = `${data.href || ''} ${data.title || ''}`;
      if (data.loggedIn || isLoggedInHtml(htmlProbe) || data.mylists) {
        const detected =
          (data.href && /\/mylists\//i.test(data.href) ? usernameFromUrl(data.href) : null) ??
          (data.profileHref ? usernameFromUrl(data.profileHref) : null);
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
      }
      return;
    }

    if (currentPhase !== 'importing') return;
    if (busyRef.current) return;

    const job = jobsRef.current[0];
    if (!job) return;

    busyRef.current = true;
    try {
      const items = (data.items || []) as SearchResult[];
      if (!job.seenUrls) job.seenUrls = new Set<string>();

      const pageFromJob = job.page;
      const pageFromUrl = pageFromPath(data.path || data.href, data.currentPage || 1);

      // WebView stayed on previous page — retry navigation instead of treating as "done".
      if (pageFromUrl !== pageFromJob) {
        const retries = (job.wrongPageRetries || 0) + 1;
        job.wrongPageRetries = retries;
        setLastDebug(
          `${job.label}: очікували стор. ${pageFromJob}, отримали ${pageFromUrl} (спроба ${retries}) · ${data.href || ''}`,
        );
        if (retries <= 3) {
          setStatusText(`Імпорт: ${job.label} — переходжу на стор. ${pageFromJob}…`);
          loadListUrl(
            listPageUrl(normalizeUsername(usernameRef.current), job.path, pageFromJob),
            pageFromJob,
            retries >= 2,
          );
          return;
        }
        // Give up on this list after retries
        setStatusText(`«${job.label}»: зупинка на стор. ${pageFromUrl} (зібрано ${job.seenUrls.size})`);
        advanceOrFinish();
        return;
      }
      job.wrongPageRetries = 0;

      let detectedMax = Math.max(data.maxPage || 1, job.maxPage || 1);
      if (data.hasNext) detectedMax = Math.max(detectedMax, pageFromJob + 1);
      if (items.length >= FULL_PAGE_MIN) {
        detectedMax = Math.max(detectedMax, pageFromJob + 1);
      }
      if (data.totalCount && data.totalCount > 0) {
        job.totalCount = data.totalCount;
        detectedMax = Math.max(detectedMax, Math.ceil(data.totalCount / PAGE_SIZE));
      } else if (job.totalCount) {
        detectedMax = Math.max(detectedMax, Math.ceil(job.totalCount / PAGE_SIZE));
      }
      job.maxPage = detectedMax;

      setLastDebug(
        `${job.label}: стор. ${pageFromJob}/${job.maxPage}` +
          ` · на сторінці ${items.length}` +
          (job.totalCount ? ` · всього ~${job.totalCount}` : '') +
          (data.hasNext ? ' · Наступна' : '') +
          ` · унікальних ${job.seenUrls.size}` +
          ` · ${data.href || ''}`,
      );

      let added = 0;
      let newOnPage = 0;
      for (const item of items) {
        if (!item.url || !item.name) continue;
        if (!job.seenUrls.has(item.url)) {
          job.seenUrls.add(item.url);
          newOnPage += 1;
        }
        await upsertFromListItem(
          {
            url: item.url,
            name: item.name,
            posterUrl: item.posterUrl,
            episodesCurrent: item.episodesCurrent,
            episodesTotal: item.episodesTotal,
            genres: item.genres || [],
          },
          job.favorite ? 'watching' : job.status,
          !!job.favorite,
        );
        added += 1;
      }
      importedRef.current += added;
      setImported(importedRef.current);
      // Stopped (or started over) while this page was being saved.
      if (phaseRef.current !== 'importing' || jobsRef.current[0] !== job) return;

      const reachedEndByCount =
        !!job.totalCount && job.seenUrls.size >= job.totalCount;
      const duplicatePage = items.length > 0 && newOnPage === 0;
      const moreByNav =
        Boolean(data.hasNext) ||
        pageFromJob < (job.maxPage || 1) ||
        items.length >= FULL_PAGE_MIN;

      const shouldContinue =
        !reachedEndByCount &&
        !duplicatePage &&
        items.length > 0 &&
        pageFromJob < HARD_PAGE_CAP &&
        moreByNav;

      if (shouldContinue) {
        job.page = pageFromJob + 1;
        setStatusText(
          `Імпорт: ${job.label} (стор. ${job.page}/${job.maxPage || '?'}` +
            (job.totalCount ? `, всього ~${job.totalCount}` : '') +
            `, зібрано ${job.seenUrls.size})…`,
        );
        // In-place navigation — no remount, no ?query (that broke pagination).
        loadListUrl(
          listPageUrl(normalizeUsername(usernameRef.current), job.path, job.page),
          job.page,
          false,
        );
      } else {
        if (items.length === 0 && pageFromJob <= 1) {
          setStatusText(`Пропуск «${job.label}» (порожній список)`);
        } else {
          setStatusText(
            `«${job.label}»: зібрано ${job.seenUrls.size}` +
              (job.totalCount ? ` / ~${job.totalCount}` : ''),
          );
        }
        advanceOrFinish();
      }
    } finally {
      setTimeout(() => {
        busyRef.current = false;
      }, 500);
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
