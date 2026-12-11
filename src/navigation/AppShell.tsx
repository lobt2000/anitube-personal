import { createContext, useContext, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { OngoingScreen } from '../screens/OngoingScreen';
import { AddScreen } from '../screens/AddScreen';
import { ForYouScreen } from '../screens/ForYouScreen';
import { HistoryScreen } from '../screens/HistoryScreen';
import { AccountScreen } from '../screens/AccountScreen';
import { WatchScreen } from '../screens/WatchScreen';
import { colors, spacing } from '../theme';

export type WatchTarget = { titleId: number | null; url: string; name: string };

type TabKey = 'ongoing' | 'add' | 'foryou' | 'history' | 'account';

type Nav = {
  openWatch: (target: WatchTarget) => void;
  goHome: () => void;
};

const NavContext = createContext<Nav | null>(null);

export function useAppNav(): Nav {
  const value = useContext(NavContext);
  if (!value) throw new Error('Nav missing');
  return value;
}

export function AppShell() {
  const [tab, setTab] = useState<TabKey>('ongoing');
  const [watch, setWatch] = useState<WatchTarget | null>(null);

  const nav = useMemo<Nav>(
    () => ({
      openWatch: (target) => setWatch(target),
      goHome: () => setWatch(null),
    }),
    [],
  );

  if (watch) {
    return (
      <NavContext.Provider value={nav}>
        <StatusBar style="light" />
        <WatchScreen
          titleId={watch.titleId}
          url={watch.url}
          name={watch.name}
          onBack={() => setWatch(null)}
        />
      </NavContext.Provider>
    );
  }

  return (
    <NavContext.Provider value={nav}>
      <StatusBar style="light" />
      <View style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.title}>
            {tab === 'ongoing'
              ? 'Список'
              : tab === 'add'
                ? 'Додати'
                : tab === 'foryou'
                  ? 'Для вас'
                  : tab === 'history'
                    ? 'Історія'
                    : 'Акаунт'}
          </Text>
        </View>
        <View style={styles.body}>
          {tab === 'ongoing' ? <OngoingScreen /> : null}
          {tab === 'add' ? <AddScreen /> : null}
          {tab === 'foryou' ? <ForYouScreen /> : null}
          {tab === 'history' ? <HistoryScreen /> : null}
          {tab === 'account' ? <AccountScreen /> : null}
        </View>
        <View style={styles.tabs}>
          {(
            [
              ['ongoing', 'Список'],
              ['add', 'Додати'],
              ['foryou', 'Для вас'],
              ['history', 'Історія'],
              ['account', 'Акаунт'],
            ] as const
          ).map(([key, label]) => (
            <Pressable key={key} style={styles.tabBtn} onPress={() => setTab(key)}>
              <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </NavContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingTop: 36,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
  },
  body: {
    flex: 1,
  },
  tabs: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingBottom: 10,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
  },
  tabText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  tabTextActive: {
    color: colors.accent,
  },
});