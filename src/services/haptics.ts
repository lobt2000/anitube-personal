import * as Haptics from 'expo-haptics';

// Feedback is a nicety: fire and forget, and ignore devices that cannot vibrate.
const ignore = () => undefined;

export function tapLight(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(ignore);
}

export function selection(): void {
  void Haptics.selectionAsync().catch(ignore);
}

export function success(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(ignore);
}
