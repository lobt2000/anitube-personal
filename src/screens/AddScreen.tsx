import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { fetchAnimeMetadata, searchAnime } from '../anitube/fetch';
import { STATUS_LABELS } from '../anitube/lists';
import { newsIdFromUrl, titleNewsId } from '../anitube/parser';
import { ListSeparator } from '../components/ListSeparator';
import { TitleCard } from '../components/TitleCard';
import { listTitles } from '../db/database';
import type { ParsedAnime, SearchResult, TitleRow, TitleStatus } from '../db/types';
import { asLink } from '../lib/animeLink';
import { describeSiteError, errorMessage } from '../lib/errorMessage';
import { openWatch } from '../navigation/watch';
import { success } from '../services/haptics';
import { addParsedTitle, addTitleByUrl } from '../services/updater';
import { colors, spacing } from '../theme';

/** `parsed` is set for a pasted link: its page is already read, so adding needs no request. */
type Found = SearchResult & { parsed?: ParsedAnime };

/** The same title can have an old and a new URL on AniTube; the news id stays. */
const keyOf = (url: string) => newsIdFromUrl(url) ?? url;

async function readTracked(): Promise<Map<string, TitleRow>> {
  const rows = await listTitles('all');
  return new Map(rows.map((row) => [titleNewsId(row) ?? row.anitube_url, row]));
}

async function find(input: string): Promise<Found[]> {
  const link = asLink(input);
  if (!link) return searchAnime(input);
  const parsed = await fetchAnimeMetadata(link);
  // 0 means the page doesn't say, as in the search results.
  return [{ ...parsed, episodesCurrent: parsed.episodesCurrent || null, parsed }];
}

function subtitleFor(item: Found): string {
  if (item.episodesCurrent == null) return item.genres.slice(0, 3).join(', ');
  return `Серій: ${item.episodesCurrent}${item.episodesTotal != null ? ` з ${item.episodesTotal}` : ''}`;
}

export function AddScreen() {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [addingUrl, setAddingUrl] = useState<string | null>(null);
  const [results, setResults] = useState<Found[]>([]);
  const [tracked, setTracked] = useState<ReadonlyMap<string, TitleRow>>(() => new Map());
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  // On focus too: a title can change while the player is open over this screen.
  useFocusEffect(
    useCallback(() => {
      void readTracked()
        .then(setTracked)
        .catch(() => undefined);
    }, []),
  );

  const onSearch = async () => {
    if (searching || !query.trim()) return;
    // The button leaves it open, over the results.
    Keyboard.dismiss();
    setSearching(true);
    setMessage(null);
    try {
      const found = await find(query);
      setResults(found);
      setMessage({ text: found.length ? `Знайдено: ${found.length}` : 'Нічого не знайдено' });
    } catch (error) {
      const text = errorMessage(error);
      setMessage({
        text: /URL must be on/.test(text)
          ? 'Потрібне посилання з anitube.in.ua'
          : `Пошук не вдався: ${describeSiteError(text)}`,
        error: true,
      });
    } finally {
      setSearching(false);
    }
  };

  const add = async (item: Found, status: TitleStatus) => {
    setAddingUrl(item.url);
    setMessage(null);
    try {
      const title = item.parsed
        ? await addParsedTitle(item.parsed, { status })
        : await addTitleByUrl(item.url, { status });
      success();
      setTracked((map) => new Map(map).set(keyOf(item.url), title));
    } catch (error) {
      setMessage({
        text: `Не вдалося додати «${item.name}»: ${describeSiteError(errorMessage(error))}`,
        error: true,
      });
    } finally {
      setAddingUrl(null);
    }
  };

  return (
    <View style={styles.container}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Назва або посилання на AniTube"
        accessibilityLabel="Назва або посилання на AniTube"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
        style={styles.input}
        onSubmitEditing={() => void onSearch()}
      />
      <Pressable
        style={[styles.button, (searching || !query.trim()) && styles.disabled]}
        disabled={searching || !query.trim()}
        onPress={() => void onSearch()}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>Знайти</Text>
      </Pressable>

      {searching ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.md }} />
      ) : null}
      {message ? (
        <Text style={[styles.message, message.error && styles.error]}>{message.text}</Text>
      ) : null}

      <FlatList
        data={results}
        keyExtractor={(item) => item.url}
        style={{ marginTop: spacing.md }}
        contentContainerStyle={styles.list}
        // The first tap on a button works even with the keyboard open.
        keyboardShouldPersistTaps="handled"
        ItemSeparatorComponent={ListSeparator}
        renderItem={({ item }) => {
          const title = tracked.get(keyOf(item.url));
          const adding = addingUrl === item.url;
          return (
            <View style={styles.cardBlock}>
              <TitleCard
                name={item.name}
                posterUrl={item.posterUrl}
                subtitle={subtitleFor(item)}
                // A look at the page; only the buttons add to a list.
                onPress={() =>
                  openWatch({
                    titleId: title?.id ?? null,
                    url: title?.anitube_url ?? item.url,
                    name: item.name,
                  })
                }
              />
              <View style={styles.actions}>
                {title ? (
                  <Text style={styles.inList}>✓ У списку «{STATUS_LABELS[title.status]}»</Text>
                ) : adding ? (
                  <Text style={styles.inList}>Додаю…</Text>
                ) : (
                  (['watching', 'planned'] as const).map((status) => (
                    <Pressable
                      key={status}
                      style={[styles.actionBtn, addingUrl != null && styles.disabled]}
                      disabled={addingUrl != null}
                      onPress={() => void add(item, status)}
                      accessibilityRole="button"
                      accessibilityLabel={`Додати «${item.name}» у «${STATUS_LABELS[status]}»`}
                    >
                      <Text style={styles.actionText}>
                        {status === 'watching' ? 'Дивлюсь' : 'В план'}
                      </Text>
                    </Pressable>
                  ))
                )}
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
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
  error: {
    color: colors.danger,
  },
  list: {
    paddingBottom: spacing.xl,
  },
  cardBlock: {
    gap: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 36,
    paddingLeft: 64 + spacing.md,
  },
  actionBtn: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  inList: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
});
