import { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  View,
  Pressable,
  Alert,
} from 'react-native';
import { ListSeparator } from '../components/ListSeparator';
import { TitleCard } from '../components/TitleCard';
import type { SearchResult } from '../db/types';
import { searchAnime } from '../anitube/fetch';
import { errorMessage } from '../lib/errorMessage';
import { openWatch } from '../navigation/watch';
import { addTitleByUrl } from '../services/updater';
import { colors, spacing } from '../theme';

export function AddScreen() {
  const [url, setUrl] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const addUrl = async (targetUrl: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const title = await addTitleByUrl(targetUrl);
      setMessage(`Додано: ${title.name}`);
      setUrl('');
      openWatch({
        titleId: title.id,
        url: title.anitube_url,
        name: title.name,
      });
    } catch (error) {
      Alert.alert('Не вдалося додати', errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const onSearch = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const found = await searchAnime(query);
      setResults(found);
      setMessage(found.length ? `Знайдено: ${found.length}` : 'Нічого не знайдено');
    } catch (error) {
      Alert.alert('Пошук не вдався', errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>Посилання на сторінку аніме</Text>
      <TextInput
        value={url}
        onChangeText={setUrl}
        placeholder="https://anitube.in.ua/....html"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
      <Pressable
        style={[styles.button, busy && styles.disabled]}
        disabled={busy || !url.trim()}
        onPress={() => void addUrl(url)}
      >
        <Text style={styles.buttonText}>Додати за URL</Text>
      </Pressable>

      <Text style={[styles.label, { marginTop: spacing.xl }]}>Пошук на AniTube</Text>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Назва аніме"
        placeholderTextColor={colors.textMuted}
        style={styles.input}
        onSubmitEditing={() => void onSearch()}
      />
      <Pressable
        style={[styles.button, styles.secondary, busy && styles.disabled]}
        disabled={busy || !query.trim()}
        onPress={() => void onSearch()}
      >
        <Text style={styles.buttonText}>Шукати</Text>
      </Pressable>

      {busy ? <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.md }} /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      <FlatList
        data={results}
        keyExtractor={(item) => item.url}
        style={{ marginTop: spacing.md }}
        ItemSeparatorComponent={ListSeparator}
        renderItem={({ item }) => (
          <TitleCard
            name={item.name}
            posterUrl={item.posterUrl}
            subtitle={
              item.episodesCurrent != null
                ? `Серій: ${item.episodesCurrent}${item.episodesTotal != null ? ` з ${item.episodesTotal}` : ''}`
                : item.genres.slice(0, 3).join(', ')
            }
            onPress={() => void addUrl(item.url)}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    padding: spacing.lg,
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
  button: {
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
  },
  message: {
    color: colors.accent,
    marginTop: spacing.sm,
  },
});