import type { AdditionalPlexServer } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';

export const PRIMARY_PLEX_SERVER_ID = 0;

export interface PlexServerInfo {
  id: number;
  name: string;
  machineId: string;
  webAppUrl?: string;
  ownerUserId: number;
}

/**
 * Primary server first (only if settings.plex.machineId is set, owner user 1),
 * then additional servers ordered by id.
 */
export function getAllPlexServers(): PlexServerInfo[] {
  const settings = getSettings();
  const servers: PlexServerInfo[] = [];

  if (settings.plex.machineId) {
    servers.push({
      id: PRIMARY_PLEX_SERVER_ID,
      name: settings.plex.name,
      machineId: settings.plex.machineId,
      webAppUrl: settings.plex.webAppUrl,
      ownerUserId: 1,
    });
  }

  const additional = [...settings.plexServers]
    .sort((a, b) => a.id - b.id)
    .map(({ id, name, machineId, webAppUrl, ownerUserId }) => ({
      id,
      name,
      machineId,
      webAppUrl,
      ownerUserId,
    }));

  return [...servers, ...additional];
}

export function getAdditionalPlexServer(
  id: number
): AdditionalPlexServer | undefined {
  return getSettings().plexServers.find((server) => server.id === id);
}

/** Increments plexServerSeq and returns the new value; does not save. */
export function nextPlexServerId(): number {
  const settings = getSettings();
  settings.plexServerSeq += 1;
  return settings.plexServerSeq;
}
