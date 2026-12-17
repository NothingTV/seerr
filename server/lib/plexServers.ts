import PlexTvAPI from '@server/api/plextv';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import type { AdditionalPlexServer } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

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

function loadServerOwner(server: PlexServerInfo): Promise<User | null> {
  return getRepository(User).findOne({
    select: { id: true, plexId: true, plexToken: true },
    where: { id: server.ownerUserId },
  });
}

async function hasAccessToServer(
  plexAccountId: number,
  server: PlexServerInfo
): Promise<boolean> {
  const owner = await loadServerOwner(server);

  if (owner?.plexId != null && owner.plexId === plexAccountId) {
    return true;
  }

  if (!owner?.plexToken) {
    return false;
  }

  // Errors (bad token, plex.tv down) propagate to the caller's try/catch.
  const { MediaContainer } = await new PlexTvAPI(owner.plexToken).getUsers();
  const sharedUser = (MediaContainer.User ?? []).find(
    (u) => parseInt(u.$.id) === plexAccountId
  );

  return !!sharedUser?.Server?.some(
    (s) => s.$.machineIdentifier === server.machineId
  );
}

/**
 * IDs of all servers the Plex account has access to, ascending (0 first).
 * Never throws; a failing server counts as not accessible.
 */
export async function getAccessiblePlexServerIds(
  plexAccountId: number
): Promise<number[]> {
  const accessible: number[] = [];

  for (const server of getAllPlexServers()) {
    try {
      if (await hasAccessToServer(plexAccountId, server)) {
        accessible.push(server.id);
      }
    } catch (e) {
      logger.warn('Failed to check Plex server access', {
        label: 'Plex Servers',
        serverId: server.id,
        errorMessage: e.message,
      });
    }
  }

  return accessible;
}

export interface PlexShareUser {
  id: string;
  title: string;
  username: string;
  email: string;
  thumb: string;
  plexServerIds: number[];
}

/**
 * Shares of all server owners, deduplicated by Plex id; only users with an
 * email and at least one configured server. One getUsers() call per owner;
 * a failing owner is logged and skipped.
 */
export async function listPlexShareUsers(): Promise<PlexShareUser[]> {
  const byId = new Map<string, PlexShareUser>();

  for (const server of getAllPlexServers()) {
    try {
      const owner = await loadServerOwner(server);
      if (!owner?.plexToken) {
        continue;
      }

      const { MediaContainer } = await new PlexTvAPI(
        owner.plexToken
      ).getUsers();

      for (const plexUser of MediaContainer.User ?? []) {
        const { id, title, username, email, thumb } = plexUser.$;
        if (
          !email ||
          !plexUser.Server?.some(
            (s) => s.$.machineIdentifier === server.machineId
          )
        ) {
          continue;
        }

        const existing = byId.get(id);
        if (existing) {
          if (!existing.plexServerIds.includes(server.id)) {
            existing.plexServerIds.push(server.id);
          }
        } else {
          byId.set(id, {
            id,
            title,
            username,
            email,
            thumb,
            plexServerIds: [server.id],
          });
        }
      }
    } catch (e) {
      logger.warn('Failed to list Plex server shares', {
        label: 'Plex Servers',
        serverId: server.id,
        errorMessage: e.message,
      });
    }
  }

  return [...byId.values()].map((u) => ({
    ...u,
    plexServerIds: [...u.plexServerIds].sort((a, b) => a - b),
  }));
}

/** Keeps the current home server if still accessible, else the first one. */
export function pickHomeServer(
  current: number | null | undefined,
  accessible: number[]
): number | null {
  if (
    current !== null &&
    current !== undefined &&
    accessible.includes(current)
  ) {
    return current;
  }
  return accessible[0] ?? null;
}
