export interface PlexUrlSet {
  mediaUrl?: string;
  mediaUrl4k?: string;
  iOSPlexUrl?: string;
  iOSPlexUrl4k?: string;
}

/**
 * Picks the Plex urls of the user's home server.
 * undefined/0 = primary server, null = no home server,
 * n > 0 = additional server n (never falls back to another server).
 */
export function selectPlexUrls(
  media: PlexUrlSet & { plexServerUrls?: Record<number, PlexUrlSet> },
  plexServerId: number | null | undefined
): PlexUrlSet {
  if (plexServerId === null) {
    return {};
  }
  if (plexServerId === undefined || plexServerId === 0) {
    return {
      mediaUrl: media.mediaUrl,
      mediaUrl4k: media.mediaUrl4k,
      iOSPlexUrl: media.iOSPlexUrl,
      iOSPlexUrl4k: media.iOSPlexUrl4k,
    };
  }
  return media.plexServerUrls?.[plexServerId] ?? {};
}

export interface ResolveDeepLinksInput {
  media: PlexUrlSet & { plexServerUrls?: Record<number, PlexUrlSet> };
  isPlex: boolean;
  /** false while the current user has not been loaded yet */
  userLoaded: boolean;
  plexServerId: number | null | undefined;
  isIOS: boolean;
}

/**
 * Decides which link(s) to show. For Plex only the user's home server is
 * ever used; without a loaded user no Plex link is returned at all.
 */
export function resolveDeepLinks({
  media,
  isPlex,
  userLoaded,
  plexServerId,
  isIOS,
}: ResolveDeepLinksInput): { mediaUrl?: string; mediaUrl4k?: string } {
  if (!isPlex) {
    return { mediaUrl: media.mediaUrl, mediaUrl4k: media.mediaUrl4k };
  }
  if (!userLoaded) {
    return {};
  }
  const urls = selectPlexUrls(media, plexServerId);
  return isIOS
    ? { mediaUrl: urls.iOSPlexUrl, mediaUrl4k: urls.iOSPlexUrl4k }
    : { mediaUrl: urls.mediaUrl, mediaUrl4k: urls.mediaUrl4k };
}
