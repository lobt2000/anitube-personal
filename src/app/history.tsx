import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HistoryScreen } from '../screens/HistoryScreen';
import { colors } from '../theme';

export default function HistoryRoute() {
  // No tab bar under this stack screen, so keep content above the system bar here.
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingBottom: insets.bottom, backgroundColor: colors.bg }}>
      <HistoryScreen />
    </View>
  );
}
