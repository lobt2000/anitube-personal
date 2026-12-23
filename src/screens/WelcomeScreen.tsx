import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useListImport } from '../hooks/useListImport';
import { useOnboarding } from '../onboarding/OnboardingContext';
import { success } from '../services/haptics';
import { ensureNotificationPermissions } from '../services/notifications';
import { colors, spacing } from '../theme';

type Step = 'import' | 'notify';

/** First-run flow: import AniTube lists (main path) → notification prompt → app. */
export function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  const { completeOnboarding } = useOnboarding();
  const [step, setStep] = useState<Step>('import');
  const [openAdd, setOpenAdd] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [nothingFound, setNothingFound] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const leftImportRef = useRef(false);

  const { username, setUsername, phase, statusText, startImport, startLogin, webView } =
    useListImport({
      onFinished: (n) => {
        // User already left via «Почати з нуля»; ignore a late finish.
        if (leftImportRef.current) return;
        if (n > 0) {
          success();
          setNothingFound(false);
          setImportedCount(n);
          setOpenAdd(false);
          setStep('notify');
        } else {
          setNothingFound(true);
        }
      },
    });

  const importing = phase === 'importing';

  const onImport = () => {
    setNothingFound(false);
    startImport();
  };

  const onLogin = () => {
    setNothingFound(false);
    startLogin();
  };

  const onStartFresh = () => {
    // Leaving 'import' unmounts the WebView (it is only rendered on that step).
    leftImportRef.current = true;
    setOpenAdd(true);
    setImportedCount(null);
    setStep('notify');
  };

  const finish = async (askPermission: boolean) => {
    if (finishing) return;
    setFinishing(true);
    try {
      if (askPermission) await ensureNotificationPermissions();
      await completeOnboarding({ openAdd });
    } catch {
      setFinishing(false);
    }
  };

  const containerStyle = [
    styles.container,
    { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.lg },
  ];

  if (step === 'notify') {
    return (
      <View style={containerStyle}>
        {importedCount != null ? (
          <Text style={styles.success}>Імпортовано {importedCount} тайтлів</Text>
        ) : null}
        <Text style={styles.title}>Сповіщати про нові серії?</Text>
        <View style={styles.actions}>
          <Pressable
            style={[styles.button, finishing && styles.disabled]}
            onPress={() => void finish(true)}
            disabled={finishing}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Дозволити</Text>
          </Pressable>
          <Pressable
            style={[styles.button, styles.secondary, finishing && styles.disabled]}
            onPress={() => void finish(false)}
            disabled={finishing}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Не зараз</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={containerStyle}>
      <Text style={styles.title}>Вітаємо в AniTube Personal</Text>
      <Text style={styles.subtitle}>Відстежуйте нові серії зі своїх списків AniTube.</Text>

      <TextInput
        value={username}
        onChangeText={setUsername}
        placeholder="нік або посилання на профіль"
        accessibilityLabel="Нік AniTube"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!importing}
        style={styles.input}
        returnKeyType="go"
        onSubmitEditing={() => {
          if (!importing) onImport();
        }}
      />
      <Pressable
        style={[styles.button, importing && styles.disabled]}
        onPress={onImport}
        disabled={importing}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>Імпортувати мої списки</Text>
      </Pressable>

      {nothingFound ? (
        <Text style={styles.warning}>
          Не знайшли жодного тайтла. Якщо списки приватні — увійдіть на AniTube.
        </Text>
      ) : null}

      <View style={styles.links}>
        {!importing ? (
          <Pressable onPress={onLogin} accessibilityRole="link" hitSlop={8}>
            <Text style={styles.link}>Списки приватні? Увійти на AniTube</Text>
          </Pressable>
        ) : null}
        {/* Always reachable: the only way out if an import or login never finishes. */}
        <Pressable onPress={onStartFresh} accessibilityRole="link" hitSlop={8}>
          <Text style={styles.link}>Немає акаунта? Почати з нуля →</Text>
        </Pressable>
      </View>

      {statusText && !nothingFound ? (
        <Text style={styles.status}>{statusText}</Text>
      ) : null}
      {webView}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.lg,
  },
  title: {
    color: colors.text,
    fontSize: 26,
    fontWeight: '700',
    marginBottom: spacing.sm,
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 15,
    lineHeight: 22,
    marginBottom: spacing.xl,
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
  button: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 14,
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
    fontSize: 15,
    textAlign: 'center',
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  links: {
    gap: spacing.md,
    marginTop: spacing.lg,
  },
  link: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  warning: {
    color: colors.badge,
    marginTop: spacing.md,
    lineHeight: 20,
  },
  success: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  status: {
    color: colors.textMuted,
    marginTop: spacing.md,
    fontSize: 13,
  },
});
