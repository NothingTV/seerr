import useSettings from '@app/hooks/useSettings';
import { useUser } from '@app/hooks/useUser';
import type { PlexUrlSet } from '@app/utils/plexServerUrls';
import { resolveDeepLinks } from '@app/utils/plexServerUrls';
import { MediaServerType } from '@server/constants/server';
import { useEffect, useMemo, useState } from 'react';

interface useDeepLinksProps {
  mediaUrl?: string;
  mediaUrl4k?: string;
  iOSPlexUrl?: string;
  iOSPlexUrl4k?: string;
  plexServerUrls?: Record<number, PlexUrlSet>;
}

const useDeepLinks = ({
  mediaUrl,
  mediaUrl4k,
  iOSPlexUrl,
  iOSPlexUrl4k,
  plexServerUrls,
}: useDeepLinksProps) => {
  const [isIOS, setIsIOS] = useState(false);
  const settings = useSettings();
  const { user } = useUser();
  const isPlex =
    settings.currentSettings.mediaServerType === MediaServerType.PLEX;

  // navigator is browser-only, so detect iOS after hydration
  useEffect(() => {
    setIsIOS(
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1)
    );
  }, []);

  return useMemo(
    () =>
      resolveDeepLinks({
        media: {
          mediaUrl,
          mediaUrl4k,
          iOSPlexUrl,
          iOSPlexUrl4k,
          plexServerUrls,
        },
        isPlex,
        userLoaded: !!user,
        plexServerId: user?.plexServerId,
        isIOS,
      }),
    [
      iOSPlexUrl,
      iOSPlexUrl4k,
      mediaUrl,
      mediaUrl4k,
      plexServerUrls,
      isPlex,
      user,
      isIOS,
    ]
  );
};

export default useDeepLinks;
