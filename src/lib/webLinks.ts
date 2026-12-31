/**
 * Which addresses the app's WebViews may open. Give the WebView `originWhitelist={['*']}`
 * with it: react-native-webview hands whatever its list does not match to other apps, so
 * an ad could start the store or a call without a tap.
 */
export function isWebPage(url: string): boolean {
  return /^(https?:|about:|blob:|data:)/i.test(url);
}

/** Safe to hand to the browser. */
export function isExternalLink(url: string): boolean {
  return /^https:\/\//i.test(url);
}
