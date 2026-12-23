import { router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { WatchScreen } from '../screens/WatchScreen';

export default function WatchRoute() {
  const params = useLocalSearchParams<{ url: string; name?: string; titleId?: string }>();
  const titleId = params.titleId ? Number(params.titleId) : null;
  const onBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);

  if (!params.url) return null;
  return (
    <WatchScreen
      titleId={Number.isFinite(titleId) ? titleId : null}
      url={params.url}
      name={params.name ?? ''}
      onBack={onBack}
    />
  );
}
