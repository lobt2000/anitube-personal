// Side effects that must run before routing, including when Android wakes the
// app headless for a background task (no UI mounts then).
import './src/services/background';
// Expo Router entry — must be imported last.
import 'expo-router/entry';
