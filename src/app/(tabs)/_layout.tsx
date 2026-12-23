import { Tabs } from 'expo-router';
import { Text, type ColorValue } from 'react-native';
import { colors } from '../../theme';

/** Simple glyph icons — no icon font dependency. */
function icon(glyph: string) {
  function TabIcon({ color }: { color: ColorValue }) {
    return <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;
  }
  return TabIcon;
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700', fontSize: 22 },
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Список', tabBarIcon: icon('☰') }} />
      <Tabs.Screen name="add" options={{ title: 'Додати', tabBarIcon: icon('＋') }} />
      <Tabs.Screen name="foryou" options={{ title: 'Для вас', tabBarIcon: icon('★') }} />
      <Tabs.Screen name="calendar" options={{ title: 'Розклад', tabBarIcon: icon('◷') }} />
      <Tabs.Screen name="history" options={{ title: 'Історія', tabBarIcon: icon('↺') }} />
      <Tabs.Screen name="account" options={{ title: 'Акаунт', tabBarIcon: icon('◉') }} />
    </Tabs>
  );
}
