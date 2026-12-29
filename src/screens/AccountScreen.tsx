import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { isAuthMessage } from '../anitube/myLists';
import { Button } from '../components/Button';
import { TextField } from '../components/TextField';
import { getCatalogMeta } from '../db/catalog';
import { getUsername } from '../db/settings';
import { useListImport } from '../hooks/useListImport';
import { errorMessage } from '../lib/errorMessage';
import { exportBackup, importBackup } from '../services/backup';
import { ensureBundledCatalogImported, exportWikiToDocuments } from '../services/catalogBootstrap';
import { syncCatalogIncremental } from '../services/catalogSync';
import { success } from '../services/haptics';
import { getSiteSyncState, syncToSite, type SiteSyncState } from '../services/siteSync';
import { colors, spacing } from '../theme';

function siteSyncLabel(state: SiteSyncState): string {
  if (state.pending === 0) return 'Зміни списків з додатка вже на AniTube.';
  const waiting = `Чекають надсилання: ${state.pending}.`;
  if (state.lastError && isAuthMessage(state.lastError)) {
    return `${waiting} Увійдіть на AniTube.`;
  }
  if (state.lastError) {
    const short = state.lastError.length > 80 ? `${state.lastError.slice(0, 80)}…` : state.lastError;
    return `${waiting} Остання помилка: ${short}`;
  }
  return `${waiting} Надішлються під час наступної перевірки.`;
}

/** List changes made in the app that still wait for AniTube, with a way to send them now. */
function SiteSync() {
  const [state, setState] = useState<SiteSyncState | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setState(await getSiteSyncState());
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh().catch(() => undefined);
    }, [refresh]),
  );

  const sendNow = async () => {
    setBusy(true);
    try {
      await syncToSite();
    } catch {
      // The state line shows what is still waiting and why.
    } finally {
      await refresh().catch(() => undefined);
      setBusy(false);
    }
  };

  if (!state) return null;
  return (
    <>
      <Text style={styles.hint}>{siteSyncLabel(state)}</Text>
      {state.pending > 0 ? (
        <View style={styles.row}>
          <Button
            label={busy ? 'Надсилаю…' : 'Надіслати зараз'}
            kind="secondary"
            size="small"
            disabled={busy}
            onPress={() => void sendNow()}
            style={styles.button}
          />
        </View>
      ) : null}
    </>
  );
}

/** Backup, catalog and wiki tasks: one at a time, failures shown under `title`. */
type RunBusy = (title: string, task: () => Promise<void>) => Promise<void>;

type SectionProps = { busy: boolean; runBusy: RunBusy };

function BackupSection({ busy, runBusy, onRestored }: SectionProps & { onRestored: () => void }) {
  const [info, setInfo] = useState<string | null>(null);

  const save = () =>
    runBusy('Резервна копія', async () => {
      const { titles } = await exportBackup();
      setInfo(`Копію створено. Тайтлів: ${titles}`);
    });

  const pickAndRestore = () =>
    runBusy('Відновлення', async () => {
      const restored = await importBackup();
      if (!restored) return;
      const { titles, history, hidden } = restored;
      Alert.alert(
        'Відновлено',
        `Тайтлів: ${titles}\nПодій історії: ${history}\nПриховано: ${hidden}`,
      );
      onRestored();
    });

  const confirmRestore = () =>
    Alert.alert(
      'Відновити з копії?',
      'Дані з файлу буде обʼєднано з поточними (нічого не видаляється). Статуси та ★ беруться з копії.',
      [
        { text: 'Скасувати', style: 'cancel' },
        { text: 'Вибрати файл', onPress: () => void pickAndRestore() },
      ],
    );

  return (
    <>
      <Text style={styles.heading}>Резервна копія</Text>
      <Text style={styles.hint}>Списки, прогрес та історія в одному файлі.</Text>
      <View style={styles.row}>
        <Button
          label="Зберегти копію"
          kind="secondary"
          size="small"
          disabled={busy}
          onPress={() => void save()}
          style={styles.button}
        />
        <Button
          label="Відновити"
          kind="secondary"
          size="small"
          disabled={busy}
          onPress={confirmRestore}
          style={styles.button}
        />
      </View>
      {info ? <Text style={styles.status}>{info}</Text> : null}
    </>
  );
}

/** The catalog behind «Для вас» and the details of the last import; closed until asked for. */
function AdvancedSection({ busy, runBusy, debug }: SectionProps & { debug: string | null }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  const refreshInfo = useCallback(async () => {
    const meta = await getCatalogMeta();
    setInfo(
      `Тайтлів: ${meta.entry_count}` +
        (meta.last_incremental_at
          ? `, оновлено ${new Date(meta.last_incremental_at).toLocaleDateString('uk-UA')}.`
          : '.'),
    );
  }, []);

  useEffect(() => {
    void (async () => {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setInfo(boot.reason);
      else await refreshInfo();
    })();
  }, [refreshInfo]);

  const updateCatalog = () =>
    runBusy('Каталог', async () => {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setInfo(boot.reason);
      const result = await syncCatalogIncremental({ onProgress: (p) => setInfo(p.message) });
      setInfo(
        `Оновлено: нових ${result.inserted}, змінених ${result.changed}, усього ${result.entryCount}.`,
      );
    });

  const exportWiki = () =>
    runBusy('Wiki', async () => {
      const { dir, files } = await exportWikiToDocuments();
      Alert.alert('Wiki', `Записано ${files} файлів у\n${dir}`);
      await refreshInfo();
    });

  return (
    <>
      <Pressable
        style={[styles.linkRow, styles.advancedRow]}
        onPress={() => setOpen((shown) => !shown)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Text style={styles.linkRowText}>Додатково</Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.textMuted}
        />
      </Pressable>
      {open ? (
        <>
          <Text style={styles.hint}>
            Каталог AniTube — основа рекомендацій «Для вас». {info ?? ''}
          </Text>
          <View style={styles.row}>
            <Button
              label={busy ? 'Зачекайте…' : 'Оновити каталог'}
              kind="secondary"
              size="small"
              disabled={busy}
              onPress={() => void updateCatalog()}
              style={styles.button}
            />
            <Button
              label="Експорт wiki"
              kind="secondary"
              size="small"
              disabled={busy}
              onPress={() => void exportWiki()}
              style={styles.button}
            />
          </View>
          {debug ? <Text style={styles.debug}>Останній імпорт: {debug}</Text> : null}
        </>
      ) : null}
    </>
  );
}

export function AccountScreen() {
  const {
    username,
    setUsername,
    phase,
    statusText,
    debug,
    startImport,
    startLogin,
    cancel,
    webView,
  } = useListImport({
    onFinished: (n) => {
      if (n > 0) success();
    },
  });
  const [busy, setBusy] = useState(false);

  const runBusy: RunBusy = async (title, task) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      Alert.alert(title, errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  /** The backup's nick fills the field only if it is still empty. */
  const fillUsername = () =>
    void getUsername().then((saved) => {
      if (saved) setUsername((current) => current || saved);
    });

  const importing = phase === 'importing';

  return (
    <View style={styles.container}>
      {/* Signing in or importing: AniTube's page gets the whole screen. */}
      {webView ? (
        <View style={styles.webContainer}>
          <View style={styles.webHeader}>
            <Text style={[styles.status, styles.webStatus]}>{statusText}</Text>
            {importing ? <ActivityIndicator color={colors.accent} /> : null}
            <Pressable onPress={cancel} accessibilityRole="button" hitSlop={12}>
              <Text style={styles.close}>{importing ? 'Зупинити' : 'Закрити'}</Text>
            </Pressable>
          </View>
          {webView}
        </View>
      ) : null}
      {/* Hidden, not unmounted, so the sections keep what they show. */}
      <ScrollView
        style={webView ? styles.hidden : undefined}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          style={styles.linkRow}
          onPress={() => router.push('/history')}
          accessibilityRole="button"
        >
          <Text style={styles.linkRowText}>Історія переглядів ›</Text>
        </Pressable>

        <Text style={styles.heading}>Списки AniTube</Text>
        <Text style={styles.hint}>Увійдіть на AniTube, перевірте нік та імпортуйте свої списки.</Text>
        <TextField
          value={username}
          onChangeText={setUsername}
          placeholder="нік або посилання на профіль"
          accessibilityLabel="Нік AniTube"
        />
        <View style={styles.row}>
          <Button
            label="Увійти на AniTube"
            size="small"
            onPress={startLogin}
            style={styles.button}
          />
          <Button
            label="Імпортувати списки"
            kind="secondary"
            size="small"
            onPress={startImport}
            style={styles.button}
          />
        </View>
        {statusText ? <Text style={styles.status}>{statusText}</Text> : null}
        <SiteSync />

        <BackupSection busy={busy} runBusy={runBusy} onRestored={fillUsername} />
        <AdvancedSection busy={busy} runBusy={runBusy} debug={debug} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  hidden: {
    display: 'none',
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  webContainer: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  webHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 44,
  },
  webStatus: {
    flex: 1,
    marginBottom: 0,
  },
  close: {
    color: colors.text,
    fontWeight: '700',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginBottom: spacing.sm,
  },
  advancedRow: {
    marginTop: spacing.xl,
  },
  linkRowText: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 13,
  },
  heading: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
  },
  hint: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  button: {
    flex: 1,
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
});
