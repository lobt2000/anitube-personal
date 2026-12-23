import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  Alert,
} from 'react-native';
import { router } from 'expo-router';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import {
  LIST_DEFS,
  isLoggedInHtml,
  listPageUrl,
  normalizeUsername,
  usernameFromUrl,
} from '../anitube/lists';
import { SITE_ORIGIN, USER_AGENT } from '../anitube/constants';
import { getCatalogMeta } from '../db/catalog';
import { getSetting, setSetting, upsertFromListItem } from '../db/database';
import type { SearchResult, TitleStatus } from '../db/types';
import {
  ensureBundledCatalogImported,
  exportWikiToDocuments,
} from '../services/catalogBootstrap';
import { exportBackup, importBackup } from '../services/backup';
import { syncCatalogIncremental } from '../services/catalogSync';
import { colors, spacing } from '../theme';

type Phase = 'idle' | 'login' | 'importing' | 'done';

type ImportJob = {
  path: string;
  status: TitleStatus;
  label: string;
  favorite?: boolean;
  page: number;
  maxPage?: number;
  totalCount?: number;
  /** URLs already imported in this list job (detect stuck pagination) */
  seenUrls?: Set<string>;
  /** Retries when WebView stayed on the wrong page */
  wrongPageRetries?: number;
};

/** AniTube list pages typically show ~11 titles. Full page ⇒ try next. */
const PAGE_SIZE = 11;
const FULL_PAGE_MIN = 8;
const HARD_PAGE_CAP = 120;

type ScrapedItem = {
  url: string;
  name: string;
  posterUrl: string | null;
  episodesCurrent: number | null;
  episodesTotal: number | null;
  genres: string[];
};

/** Scrape list items inside WebView — do NOT send full HTML (message size limit). */
const SCRAPE_JS = `
(function() {
  try {
    function abs(u) {
      if (!u) return null;
      try { return new URL(u, location.origin).href; } catch (e) { return u; }
    }
    function looksLikeTitle(name) {
      if (!name || name.length < 2) return false;
      var compact = name.replace(/\\s+/g, '');
      if (/^(озв\\+суб|озвучення|субтитри|суб|озв|d\\+s)$/i.test(compact)) return false;
      if (/^додано\\b/i.test(name)) return false;
      return true;
    }
    function pickName(el) {
      var h2 = el.querySelector('h2');
      if (h2) {
        var t = (h2.textContent || '').replace(/\\s+/g, ' ').trim();
        if (looksLikeTitle(t)) return t;
      }
      var titled = el.querySelector('a[title*="Перегляд"]');
      if (titled) {
        var fromAttr = (titled.getAttribute('title') || '').replace(/^Перегляд:\\s*/i, '').trim();
        if (looksLikeTitle(fromAttr)) return fromAttr;
      }
      var img = el.querySelector('img[alt]');
      if (img) {
        var alt = (img.getAttribute('alt') || '').trim();
        if (looksLikeTitle(alt)) return alt;
      }
      var links = el.querySelectorAll('a[href*=".html"]');
      for (var i = 0; i < links.length; i++) {
        var n = (links[i].textContent || '').replace(/\\s+/g, ' ').trim();
        if (looksLikeTitle(n) && n.length < 180) return n;
      }
      return '';
    }
    const items = [];
    const nodes = document.querySelectorAll('article.story, #dle-content article, .box.story, article');
    nodes.forEach(function(el) {
      const a = el.querySelector('a.short-title[title], h2 a[href], a[href*=".html"]');
      if (!a || !a.href) return;
      if (!/anitube\\.in\\.ua\\/\\d+-/i.test(a.href) && !/\\/\\d+-[^/]+\\.html/i.test(a.href)) return;
      const name = pickName(el);
      if (!name) return;
      const img = el.querySelector('img[data-src], .story_post img, .story_c_l img, img');
      const poster = img ? (img.getAttribute('data-src') || img.getAttribute('src')) : null;
      const blockText = el.innerText || el.textContent || '';
      let episodesCurrent = null, episodesTotal = null;
      const em = blockText.match(/Серій:\\s*(\\d+)\\s*з\\s*(\\d+)/i) || blockText.match(/Серій:\\s*(\\d+)/i);
      if (em) {
        episodesCurrent = parseInt(em[1], 10);
        if (em[2]) episodesTotal = parseInt(em[2], 10);
      }
      const genres = [];
      const cat = blockText.match(/Категорія:\\s*([^\\n]+)/i) || blockText.match(/Жанр:\\s*([^\\n]+)/i);
      if (cat) {
        cat[1].split(',').forEach(function(g) {
          const t = g.trim();
          if (t) genres.push(t);
        });
      }
      items.push({
        url: abs(a.href),
        name: name,
        posterUrl: abs(poster),
        episodesCurrent: episodesCurrent,
        episodesTotal: episodesTotal,
        genres: genres
      });
    });

    const seen = {};
    const uniq = [];
    items.forEach(function(it) {
      if (!it.url || seen[it.url]) return;
      seen[it.url] = 1;
      uniq.push(it);
    });

    let maxPage = 1;
    let currentPage = 1;
    let hasNext = false;
    const naviPages = document.querySelector('div.navigation span.navi_pages, span.navi_pages');
    const navRoot = document.querySelector('div.navigation') || naviPages;
    if (naviPages) {
      Array.from(naviPages.querySelectorAll('a, span')).forEach(function(el) {
        const txt = (el.textContent || '').trim();
        const n = parseInt(txt, 10);
        if (!isNaN(n) && n > maxPage) maxPage = n;
        if (el.tagName === 'SPAN' && !isNaN(n) && !el.querySelector('a')) {
          currentPage = n;
        }
        if (el.tagName === 'A') {
          const hm = (el.getAttribute('href') || '').match(/page\\/(\\d+)/i);
          if (hm) {
            const pn = parseInt(hm[1], 10);
            if (pn > maxPage) maxPage = pn;
          }
        }
      });
    }
    if (navRoot) {
      Array.from(navRoot.querySelectorAll('a')).forEach(function(a) {
        const label = (a.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        if (label.indexOf('наступна') !== -1 || label.indexOf('next') !== -1) {
          hasNext = true;
          const hm = (a.getAttribute('href') || '').match(/page\\/(\\d+)/i);
          if (hm) {
            const pn = parseInt(hm[1], 10);
            if (pn > maxPage) maxPage = pn;
          }
        }
      });
    }
    const urlPage = (location.pathname.match(/\\/page\\/(\\d+)/i) || [])[1];
    if (urlPage) currentPage = parseInt(urlPage, 10) || currentPage;
    else if (!/\\/page\\/\\d+/i.test(location.pathname)) currentPage = 1;
    if (hasNext && maxPage <= currentPage) maxPage = currentPage + 1;

    let totalCount = null;
    const bodyText = document.body ? (document.body.innerText || '') : '';
    const cm = bodyText.match(/Знайдено\\s*:?\\s*(\\d+)/i)
      || bodyText.match(/Всього\\s*:?\\s*(\\d+)/i);
    if (cm) totalCount = parseInt(cm[1], 10);

    // Own profile link: look near the logout link first (comments contain other users' links).
    var profileHref = null;
    try {
      var logout = document.querySelector('a[href*="logout"]');
      var scope = logout;
      for (var up = 0; up < 4 && scope && !profileHref; up++) {
        scope = scope.parentElement;
        if (!scope) break;
        var own = scope.querySelector('a[href*="/user/"]');
        if (own) profileHref = own.getAttribute('href');
      }
      if (!profileHref) {
        var panel = document.querySelector('.log_links a[href*="/user/"], .login_block a[href*="/user/"], .loginbox a[href*="/user/"]');
        if (panel) profileHref = panel.getAttribute('href');
      }
    } catch (e) {}

    var mylists = null;
    try {
      if (typeof MyLists !== 'undefined' && MyLists) {
        mylists = MyLists.mylists || MyLists.lists || null;
      }
    } catch (e) {}

    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'page',
      href: location.href,
      path: location.pathname,
      title: document.title || '',
      items: uniq,
      articles: uniq.length,
      maxPage: maxPage,
      currentPage: currentPage,
      hasNext: hasNext,
      totalCount: totalCount,
      mylists: mylists,
      profileHref: profileHref,
      loggedIn: !!(document.querySelector('a[href*=\"logout\"], a[href*=\"action=logout\"]') || (document.body && /вийти/i.test(document.body.innerText || '')))
    }));
  } catch (e) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', message: String(e) }));
  }
  true;
})();
`;

function pageFromPath(pathnameOrHref: string | undefined, fallback = 1): number {
  if (!pathnameOrHref) return fallback;
  const m = pathnameOrHref.match(/\/page\/(\d+)/i);
  return m ? parseInt(m[1], 10) || fallback : 1;
}

export function AccountScreen() {
  const [username, setUsername] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [statusText, setStatusText] = useState<string | null>(null);
  const [imported, setImported] = useState(0);
  const [webUri, setWebUri] = useState(`${SITE_ORIGIN}/`);
  const [webKey, setWebKey] = useState(0);
  const [lastDebug, setLastDebug] = useState<string | null>(null);

  const jobsRef = useRef<ImportJob[]>([]);
  const webRef = useRef<InstanceType<typeof WebView> | null>(null);
  const busyRef = useRef(false);
  const importedRef = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const usernameRef = useRef('');
  const expectedPageRef = useRef(1);

  useEffect(() => {
    void getSetting('anitube_username').then((v) => {
      if (v) {
        setUsername(v);
        usernameRef.current = v;
      }
    });
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    usernameRef.current = username;
  }, [username]);

  const queue = useMemo(() => {
    const user = normalizeUsername(username);
    if (!user) return [] as ImportJob[];
    const listJobs: ImportJob[] = LIST_DEFS.map((d) => ({
      path: d.path,
      status: d.status,
      label: d.label,
      page: 1,
    }));
    listJobs.push({
      path: 'favorites',
      status: 'watching',
      label: 'Улюблені',
      favorite: true,
      page: 1,
    });
    return listJobs;
  }, [username]);

  const setPhaseSafe = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const loadListUrl = useCallback((url: string, page: number, remount: boolean) => {
    expectedPageRef.current = page;
    // Never append ?cachebust — AniTube/DLE often ignores or resets pagination.
    if (remount) {
      setWebUri(url);
      setWebKey((k) => k + 1);
    } else {
      setWebUri(url);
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
    void setSetting('anitube_username', user);
    usernameRef.current = user;
    setUsername(user);
    jobsRef.current = queue.map((j) => ({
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
  }, [queue, username, loadListUrl]);

  const advanceOrFinish = useCallback(() => {
    jobsRef.current.shift();
    const next = jobsRef.current[0];
    const user = normalizeUsername(usernameRef.current);
    if (!next) {
      setPhaseSafe('done');
      setStatusText(`Готово. Імпортовано записів: ${importedRef.current}`);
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
      articles?: number;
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
          await setSetting('anitube_username', detected);
        }
        setStatusText(
          detected || usernameRef.current
            ? `Ви увійшли${detected || usernameRef.current ? ` як ${detected || usernameRef.current}` : ''}. Натисніть «Імпортувати списки».`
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

  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogInfo, setCatalogInfo] = useState<string | null>(null);

  const refreshCatalogInfo = useCallback(async () => {
    const meta = await getCatalogMeta();
    setCatalogInfo(
      `Каталог: ${meta.entry_count} тайтлів` +
        (meta.max_page ? `, max стор. ${meta.max_page}` : '') +
        (meta.last_incremental_at
          ? `, sync ${new Date(meta.last_incremental_at).toLocaleString('uk-UA')}`
          : ''),
    );
  }, []);

  useEffect(() => {
    void (async () => {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setCatalogInfo(boot.reason);
      else await refreshCatalogInfo();
    })();
  }, [refreshCatalogInfo]);

  const runCatalogSync = async () => {
    setCatalogBusy(true);
    try {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setCatalogInfo(boot.reason);
      const result = await syncCatalogIncremental({
        onProgress: (p) => setCatalogInfo(p.message),
      });
      setCatalogInfo(
        `Каталог оновлено: +${result.inserted} нових, ~${result.changed} змін, сторінок ${result.pagesFetched}, всього ${result.entryCount}`,
      );
    } catch (error) {
      Alert.alert('Каталог', error instanceof Error ? error.message : String(error));
    } finally {
      setCatalogBusy(false);
    }
  };

  const runBackupExport = async () => {
    setCatalogBusy(true);
    try {
      const { titles } = await exportBackup();
      setCatalogInfo(`Резервну копію створено: ${titles} тайтлів`);
    } catch (error) {
      Alert.alert('Резервна копія', error instanceof Error ? error.message : String(error));
    } finally {
      setCatalogBusy(false);
    }
  };

  const runBackupImport = () => {
    Alert.alert(
      'Відновити з копії?',
      'Дані з файлу буде обʼєднано з поточними (нічого не видаляється). Статуси та ★ беруться з копії.',
      [
        { text: 'Скасувати', style: 'cancel' },
        {
          text: 'Вибрати файл',
          onPress: () => {
            void (async () => {
              setCatalogBusy(true);
              try {
                const r = await importBackup();
                if (r) {
                  Alert.alert(
                    'Відновлено',
                    `Тайтлів: ${r.titles}\nПодій історії: ${r.history}\nПриховано: ${r.hidden}`,
                  );
                  const saved = await getSetting('anitube_username');
                  if (saved && !usernameRef.current) setUsername(saved);
                }
              } catch (error) {
                Alert.alert('Відновлення', error instanceof Error ? error.message : String(error));
              } finally {
                setCatalogBusy(false);
              }
            })();
          },
        },
      ],
    );
  };

  const runWikiExport = async () => {
    setCatalogBusy(true);
    try {
      const { dir, files } = await exportWikiToDocuments();
      Alert.alert('Wiki', `Записано ${files} файлів у\n${dir}`);
      await refreshCatalogInfo();
    } catch (error) {
      Alert.alert('Wiki', error instanceof Error ? error.message : String(error));
    } finally {
      setCatalogBusy(false);
    }
  };

  const showWeb = phase === 'login' || phase === 'importing';

  return (
    <View style={styles.container}>
      <Pressable
        style={styles.historyRow}
        onPress={() => router.push('/history')}
        accessibilityRole="button"
      >
        <Text style={styles.historyRowText}>Історія переглядів ›</Text>
      </Pressable>

      <Text style={styles.hint}>
        Увійдіть на AniTube у вікні нижче, переконайтесь що нік правильний, потім «Імпортувати
        списки». Імпорт читає всі сторінки: Переглядаю / Заплановано / Переглянуто / Відкладено /
        Покинуто / Улюблені.
      </Text>

      <Text style={styles.label}>Нік AniTube</Text>
      <TextInput
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="нік або посилання на профіль"
        placeholderTextColor={colors.textMuted}
        style={styles.input}
      />

      <View style={styles.row}>
        <Pressable style={styles.button} onPress={startLogin}>
          <Text style={styles.buttonText}>Увійти на AniTube</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.secondary, phase === 'importing' && styles.disabled]}
          disabled={phase === 'importing'}
          onPress={startImport}
        >
          <Text style={styles.buttonText}>Імпортувати списки</Text>
        </Pressable>
      </View>

      {statusText ? <Text style={styles.status}>{statusText}</Text> : null}
      {lastDebug ? <Text style={styles.debug}>{lastDebug}</Text> : null}
      {imported > 0 ? <Text style={styles.status}>У БД додано/оновлено: {imported}</Text> : null}
      {phase === 'importing' ? (
        <ActivityIndicator color={colors.accent} style={{ marginVertical: spacing.sm }} />
      ) : null}

      <Text style={[styles.label, { marginTop: spacing.md }]}>Каталог AniTube (для рекомендацій)</Text>
      {catalogInfo ? <Text style={styles.debug}>{catalogInfo}</Text> : null}
      <View style={styles.row}>
        <Pressable
          style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
          disabled={catalogBusy}
          onPress={() => void runCatalogSync()}
        >
          <Text style={styles.buttonText}>
            {catalogBusy ? 'Зачекайте…' : 'Оновити каталог'}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
          disabled={catalogBusy}
          onPress={() => void runWikiExport()}
        >
          <Text style={styles.buttonText}>Експорт wiki</Text>
        </Pressable>
      </View>

      <Text style={styles.label}>Резервна копія списків (JSON)</Text>
      <View style={styles.row}>
        <Pressable
          style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
          disabled={catalogBusy}
          onPress={() => void runBackupExport()}
        >
          <Text style={styles.buttonText}>Зберегти копію</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
          disabled={catalogBusy}
          onPress={runBackupImport}
        >
          <Text style={styles.buttonText}>Відновити</Text>
        </Pressable>
      </View>

      {showWeb ? (
        <WebView
          key={`wv-${webKey}`}
          ref={webRef}
          source={{ uri: webUri }}
          userAgent={USER_AGENT}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          javaScriptEnabled
          domStorageEnabled
          onLoadEnd={() => {
            setTimeout(() => {
              webRef.current?.injectJavaScript(SCRAPE_JS);
            }, 1100);
          }}
          onMessage={(e) => {
            void onMessage(e);
          }}
          style={styles.web}
        />
      ) : (
        <Text style={styles.footer}>
          Після імпорту відкрийте «Список» і фільтр «Переглянуто» — має бути всі сторінки, не лише
          11. «Для вас» будується з Переглядаю + Переглянуто.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    padding: spacing.lg,
  },
  historyRow: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginBottom: spacing.md,
  },
  historyRowText: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 13,
  },
  hint: {
    color: colors.textMuted,
    lineHeight: 20,
    marginBottom: spacing.md,
  },
  label: {
    color: colors.textMuted,
    marginBottom: spacing.sm,
    fontSize: 13,
  },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  button: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondary: {
    backgroundColor: colors.accentSoft,
  },
  disabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 13,
    textAlign: 'center',
  },
  status: {
    color: colors.accent,
    marginBottom: spacing.sm,
  },
  debug: {
    color: colors.textMuted,
    fontSize: 11,
    marginBottom: spacing.sm,
  },
  web: {
    flex: 1,
    marginTop: spacing.sm,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  footer: {
    color: colors.textMuted,
    marginTop: spacing.lg,
    lineHeight: 20,
  },
});
