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
