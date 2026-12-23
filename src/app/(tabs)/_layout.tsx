import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, type ColorValue } from 'react-native';
import { colors, spacing } from '../../theme';

type IconName = ComponentProps<typeof Ionicons>['name'];
type IconColor = ComponentProps<typeof Ionicons>['color'];

/** Filled icon for the focused tab, outline otherwise. */
function icon(filled: IconName, outline: IconName) {
  function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
    return <Ionicons name={focused ? filled : outline} size={22} color={color as IconColor} />;
  }
  return TabIcon;
}

function AddButton() {
  return (
    <Pressable
      onPress={() => router.push('/add')}
      accessibilityLabel="Додати тайтл"
      accessibilityRole="button"
      hitSlop={12}
      style={{ marginRight: spacing.lg }}
    >
      <Ionicons name="add" size={28} color={colors.text} />
    </Pressable>
  );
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
      <Tabs.Screen
        name="index"
        options={{
          title: 'Список',
          tabBarIcon: icon('list', 'list-outline'),
          headerRight: () => <AddButton />,
        }}
      />
      <Tabs.Screen
        name="foryou"
        options={{ title: 'Для вас', tabBarIcon: icon('sparkles', 'sparkles-outline') }}
      />
      <Tabs.Screen
        name="calendar"
        options={{ title: 'Розклад', tabBarIcon: icon('calendar', 'calendar-outline') }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: 'Акаунт', tabBarIcon: icon('person-circle', 'person-circle-outline') }}
      />
    </Tabs>
  );
}
