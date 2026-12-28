import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HiddenScreen } from '../screens/HiddenScreen';
import { colors } from '../theme';

export default function HiddenRoute() {
  // No tab bar under this stack screen, so keep content above the system bar here.
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingBottom: insets.bottom, backgroundColor: colors.bg }}>
      <HiddenScreen />
    </View>
  );
}
