import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  Alert,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { getCatalogMeta } from '../db/catalog';
import { isAuthMessage } from '../anitube/myLists';
import { getUsername } from '../db/database';
import { errorMessage } from '../lib/errorMessage';
import {
  ensureBundledCatalogImported,
  exportWikiToDocuments,
} from '../services/catalogBootstrap';
import { exportBackup, importBackup } from '../services/backup';
import { syncCatalogIncremental } from '../services/catalogSync';
import { useListImport } from '../hooks/useListImport';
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
  const [siteSync, setSiteSync] = useState<SiteSyncState | null>(null);
  const [siteSyncBusy, setSiteSyncBusy] = useState(false);

  const refreshSiteSync = useCallback(async () => {
    setSiteSync(await getSiteSyncState());
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshSiteSync().catch(() => undefined);
    }, [refreshSiteSync]),
  );

  const sendSiteSyncNow = async () => {
    setSiteSyncBusy(true);
    try {
      await syncToSite();
    } catch {
      // The state line below shows what is still waiting and why.
    } finally {
      await refreshSiteSync().catch(() => undefined);
      setSiteSyncBusy(false);
    }
  };

  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogInfo, setCatalogInfo] = useState<string | null>(null);
  const [backupInfo, setBackupInfo] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const refreshCatalogInfo = useCallback(async () => {
    const meta = await getCatalogMeta();
    setCatalogInfo(
      `Тайтлів: ${meta.entry_count}` +
        (meta.last_incremental_at
          ? `, оновлено ${new Date(meta.last_incremental_at).toLocaleDateString('uk-UA')}.`
          : '.'),
    );
  }, []);

  useEffect(() => {
    void (async () => {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setCatalogInfo(boot.reason);
      else await refreshCatalogInfo();
    })();
  }, [refreshCatalogInfo]);

  /** Catalog / backup / wiki buttons: one at a time, failures shown under `alertTitle`. */
  const runBusy = async (alertTitle: string, task: () => Promise<void>) => {
    setCatalogBusy(true);
    try {
      await task();
    } catch (error) {
      Alert.alert(alertTitle, errorMessage(error));
    } finally {
      setCatalogBusy(false);
    }
  };

  const runCatalogSync = () =>
    runBusy('Каталог', async () => {
      const boot = await ensureBundledCatalogImported();
      if (boot.imported) setCatalogInfo(boot.reason);
      const result = await syncCatalogIncremental({
        onProgress: (p) => setCatalogInfo(p.message),
      });
      setCatalogInfo(
        `Оновлено: нових ${result.inserted}, змінених ${result.changed}, усього ${result.entryCount}.`,
      );
    });

  const runBackupExport = () =>
    runBusy('Резервна копія', async () => {
      const { titles } = await exportBackup();
      setBackupInfo(`Копію створено. Тайтлів: ${titles}`);
    });

  const runBackupImport = () => {
    Alert.alert(
      'Відновити з копії?',
      'Дані з файлу буде обʼєднано з поточними (нічого не видаляється). Статуси та ★ беруться з копії.',
      [
        { text: 'Скасувати', style: 'cancel' },
        {
          text: 'Вибрати файл',
          onPress: () =>
            void runBusy('Відновлення', async () => {
              const r = await importBackup();
              if (!r) return;
              Alert.alert(
                'Відновлено',
                `Тайтлів: ${r.titles}\nПодій історії: ${r.history}\nПриховано: ${r.hidden}`,
              );
              // The backup's nick fills the field only if it is still empty.
              const saved = await getUsername();
              if (saved) setUsername((current) => current || saved);
            }),
        },
      ],
    );
  };

  const runWikiExport = () =>
    runBusy('Wiki', async () => {
      const { dir, files } = await exportWikiToDocuments();
      Alert.alert('Wiki', `Записано ${files} файлів у\n${dir}`);
      await refreshCatalogInfo();
    });

  const importing = phase === 'importing';

  // Signing in or importing: AniTube's page gets the whole screen.
  if (webView) {
    return (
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
    );
  }

  return (
    <ScrollView
      style={styles.container}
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
      <TextInput
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="нік або посилання на профіль"
        accessibilityLabel="Нік AniTube"
        placeholderTextColor={colors.textMuted}
        style={styles.input}
      />
      <View style={styles.row}>
        <Pressable style={styles.button} onPress={startLogin} accessibilityRole="button">
          <Text style={styles.buttonText}>Увійти на AniTube</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.secondary]}
          onPress={startImport}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Імпортувати списки</Text>
        </Pressable>
      </View>
      {statusText ? <Text style={styles.status}>{statusText}</Text> : null}
      {siteSync ? <Text style={styles.hint}>{siteSyncLabel(siteSync)}</Text> : null}
      {siteSync && siteSync.pending > 0 ? (
        <View style={styles.row}>
          <Pressable
            style={[styles.button, styles.secondary, siteSyncBusy && styles.disabled]}
            disabled={siteSyncBusy}
            onPress={() => void sendSiteSyncNow()}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{siteSyncBusy ? 'Надсилаю…' : 'Надіслати зараз'}</Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={styles.heading}>Резервна копія</Text>
      <Text style={styles.hint}>Списки, прогрес та історія в одному файлі.</Text>
      <View style={styles.row}>
        <Pressable
          style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
          disabled={catalogBusy}
          onPress={() => void runBackupExport()}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Зберегти копію</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
          disabled={catalogBusy}
          onPress={runBackupImport}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Відновити</Text>
        </Pressable>
      </View>
      {backupInfo ? <Text style={styles.status}>{backupInfo}</Text> : null}

      <Pressable
        style={[styles.linkRow, styles.advancedRow]}
        onPress={() => setAdvancedOpen((open) => !open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: advancedOpen }}
      >
        <Text style={styles.linkRowText}>Додатково</Text>
        <Ionicons
          name={advancedOpen ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.textMuted}
        />
      </Pressable>
      {advancedOpen ? (
        <>
          <Text style={styles.hint}>
            Каталог AniTube — основа рекомендацій «Для вас». {catalogInfo ?? ''}
          </Text>
          <View style={styles.row}>
            <Pressable
              style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
              disabled={catalogBusy}
              onPress={() => void runCatalogSync()}
              accessibilityRole="button"
            >
              <Text style={styles.buttonText}>{catalogBusy ? 'Зачекайте…' : 'Оновити каталог'}</Text>
            </Pressable>
            <Pressable
              style={[styles.button, styles.secondary, catalogBusy && styles.disabled]}
              disabled={catalogBusy}
              onPress={() => void runWikiExport()}
              accessibilityRole="button"
            >
              <Text style={styles.buttonText}>Експорт wiki</Text>
            </Pressable>
          </View>
          {debug ? <Text style={styles.debug}>Останній імпорт: {debug}</Text> : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  webContainer: {
    flex: 1,
    backgroundColor: colors.bg,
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
});
