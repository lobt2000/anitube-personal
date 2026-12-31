import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { normalizeAnimeUrl } from '../anitube/parser';
import { WatchScreen } from '../screens/WatchScreen';

/** Any site or app can open this route by link, so only AniTube's pages get in. */
function siteUrl(url: string | undefined): string | null {
  try {
    return url ? normalizeAnimeUrl(url) : null;
  } catch {
    return null;
  }
}

export default function WatchRoute() {
  const params = useLocalSearchParams<{ url: string; name?: string; titleId?: string }>();
  const titleId = params.titleId ? Number(params.titleId) : null;
  const onBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);

  const url = siteUrl(params.url);
  if (!url) return <Redirect href="/" />;
  return (
    <WatchScreen
      titleId={Number.isFinite(titleId) ? titleId : null}
      url={url}
      name={params.name ?? ''}
      onBack={onBack}
    />
  );
}
