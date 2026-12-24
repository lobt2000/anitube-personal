import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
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
    return `${waiting} Увійдіть на AniTube кнопкою вище.`;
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
    imported,
    debug,
    startImport,
    startLogin,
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
        `Каталог оновлено: +${result.inserted} нових, ~${result.changed} змін, сторінок ${result.pagesFetched}, всього ${result.entryCount}`,
      );
    });

  const runBackupExport = () =>
    runBusy('Резервна копія', async () => {
      const { titles } = await exportBackup();
      setCatalogInfo(`Резервну копію створено: ${titles} тайтлів`);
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

  return (
    <View style={styles.container}>
      {webView ? null : (
        <Pressable
          style={styles.historyRow}
          onPress={() => router.push('/history')}
          accessibilityRole="button"
        >
          <Text style={styles.historyRowText}>Історія переглядів ›</Text>
        </Pressable>
      )}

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
      {debug ? <Text style={styles.debug}>{debug}</Text> : null}
      {imported > 0 ? <Text style={styles.status}>У БД додано/оновлено: {imported}</Text> : null}
      {phase === 'importing' ? (
        <ActivityIndicator color={colors.accent} style={{ marginVertical: spacing.sm }} />
      ) : null}

      {siteSync ? (
        <>
          <Text style={[styles.label, { marginTop: spacing.md }]}>Синхронізація з AniTube</Text>
          <Text style={styles.debug}>{siteSyncLabel(siteSync)}</Text>
          {siteSync.pending > 0 ? (
            <View style={styles.row}>
              <Pressable
                style={[styles.button, styles.secondary, siteSyncBusy && styles.disabled]}
                disabled={siteSyncBusy}
                onPress={() => void sendSiteSyncNow()}
                accessibilityRole="button"
              >
                <Text style={styles.buttonText}>
                  {siteSyncBusy ? 'Надсилаю…' : 'Надіслати зараз'}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </>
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

      {webView ?? (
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
  footer: {
    color: colors.textMuted,
    marginTop: spacing.lg,
    lineHeight: 20,
  },
});
