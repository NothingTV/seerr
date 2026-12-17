import useSettings from '@app/hooks/useSettings';
import { useUser } from '@app/hooks/useUser';
import type { PlexUrlSet } from '@app/utils/plexServerUrls';
import { selectPlexUrls } from '@app/utils/plexServerUrls';
import { MediaServerType } from '@server/constants/server';
import { useEffect, useState } from 'react';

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
  const [returnedMediaUrl, setReturnedMediaUrl] = useState(mediaUrl);
  const [returnedMediaUrl4k, setReturnedMediaUrl4k] = useState(mediaUrl4k);
  const settings = useSettings();
  const { user } = useUser();
  const plexServerId = user?.plexServerId;

  useEffect(() => {
    const isPlex =
      settings.currentSettings.mediaServerType === MediaServerType.PLEX;
    const urls = isPlex
      ? selectPlexUrls(
          { mediaUrl, mediaUrl4k, iOSPlexUrl, iOSPlexUrl4k, plexServerUrls },
          plexServerId
        )
      : { mediaUrl, mediaUrl4k, iOSPlexUrl, iOSPlexUrl4k };

    if (
      isPlex &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1))
    ) {
      setReturnedMediaUrl(urls.iOSPlexUrl);
      setReturnedMediaUrl4k(urls.iOSPlexUrl4k);
    } else {
      setReturnedMediaUrl(urls.mediaUrl);
      setReturnedMediaUrl4k(urls.mediaUrl4k);
    }
  }, [
    iOSPlexUrl,
    iOSPlexUrl4k,
    mediaUrl,
    mediaUrl4k,
    plexServerId,
    plexServerUrls,
    settings.currentSettings.mediaServerType,
  ]);

  return { mediaUrl: returnedMediaUrl, mediaUrl4k: returnedMediaUrl4k };
};

export default useDeepLinks;
