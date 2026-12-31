import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddScreen } from '../screens/AddScreen';
import { colors } from '../theme';

export default function AddRoute() {
  // No tab bar under this stack screen, so keep content above the system bar here.
  const insets = useSafeAreaInsets();
  /** What to look for right away. */
  const { q } = useLocalSearchParams<{ q?: string }>();
  return (
    <View style={{ flex: 1, paddingBottom: insets.bottom, backgroundColor: colors.bg }}>
      <AddScreen initialQuery={q} />
    </View>
  );
}
