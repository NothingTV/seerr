import PlexTvAPI from '@server/api/plextv';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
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

function loadServerOwner(
  server: Pick<PlexServerInfo, 'ownerUserId'>
): Promise<User | null> {
  return getRepository(User).findOne({
    select: { id: true, plexId: true, plexToken: true },
    where: { id: server.ownerUserId },
  });
}

/** Loads an additional server's owner with plexToken, or null if missing. */
export function loadAdditionalServerOwner(
  server: AdditionalPlexServer
): Promise<User | null> {
  return loadServerOwner(server);
}

/** Drops the keys of a server from all media rows. */
export async function removePlexServerKeysFromMedia(
  serverId: number
): Promise<void> {
  const mediaRepository = getRepository(Media);
  const rows = await mediaRepository
    .createQueryBuilder('media')
    .where('media.plexServerKeys IS NOT NULL')
    .getMany();
  const changed = rows.filter((media) => media.removePlexServerKeys(serverId));
  if (changed.length > 0) {
    await mediaRepository.save(changed, { chunk: 100 });
  }
}

/**
 * Drops its keys from all media rows, resets plexServerId of affected users
 * to null and removes the entry. Settings are saved last, so a failed cleanup
 * can be retried.
 */
export async function removeAdditionalPlexServer(id: number): Promise<void> {
  await removePlexServerKeysFromMedia(id);

  await getRepository(User).update(
    { plexServerId: id },
    { plexServerId: null }
  );

  const settings = getSettings();
  settings.plexServers = settings.plexServers.filter((s) => s.id !== id);
  await settings.save();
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
 * All Plex accounts with an email found in the owners' share lists,
 * deduplicated by Plex id. plexServerIds may be empty (account is shared, but
 * not on a configured server). One getUsers() call per owner; a failing or
 * missing owner is logged and skipped. Throws when servers are configured but
 * none of them could be listed.
 */
export async function listPlexAccounts(): Promise<PlexShareUser[]> {
  const byId = new Map<string, PlexShareUser>();
  const ownerPlexIds = new Map<number, number>(); // server id -> owner plexId
  const servers = getAllPlexServers();
  let listedServers = 0;
  let lastError: Error | undefined;

  const addServer = (account: PlexShareUser, serverId: number) => {
    if (!account.plexServerIds.includes(serverId)) {
      account.plexServerIds.push(serverId);
    }
  };

  for (const server of servers) {
    try {
      const owner = await loadServerOwner(server);
      if (!owner?.plexToken) {
        logger.warn('Plex server owner is missing or has no token', {
          label: 'Plex Servers',
          serverId: server.id,
        });
        lastError = new Error(
          `Owner of Plex server ${server.id} is missing or has no token`
        );
        continue;
      }
      if (owner.plexId != null) {
        ownerPlexIds.set(server.id, owner.plexId);
      }

      const { MediaContainer } = await new PlexTvAPI(
        owner.plexToken
      ).getUsers();

      for (const plexUser of MediaContainer.User ?? []) {
        const { id, title, username, email, thumb } = plexUser.$;
        if (!email) {
          continue;
        }

        let account = byId.get(id);
        if (!account) {
          account = { id, title, username, email, thumb, plexServerIds: [] };
          byId.set(id, account);
        }
        if (
          plexUser.Server?.some(
            (s) => s.$.machineIdentifier === server.machineId
          )
        ) {
          addServer(account, server.id);
        }
      }
      listedServers += 1;
    } catch (e) {
      logger.warn('Failed to list Plex server shares', {
        label: 'Plex Servers',
        serverId: server.id,
        errorMessage: e.message,
      });
      lastError = e;
    }
  }

  // Partial failure stays non-blocking; total failure is an error, as it was
  // before additional servers existed.
  if (servers.length > 0 && listedServers === 0) {
    throw lastError ?? new Error('No Plex server could be listed');
  }

  // Plex never lists an account in its own friends list: owners always have
  // access to their own server (same rule as hasAccessToServer).
  for (const [serverId, plexId] of ownerPlexIds) {
    const account = byId.get(String(plexId));
    if (account) {
      addServer(account, serverId);
    }
  }

  return [...byId.values()].map((u) => ({
    ...u,
    plexServerIds: [...u.plexServerIds].sort((a, b) => a - b),
  }));
}

/**
 * Shares of all server owners, deduplicated by Plex id; only users with an
 * email and at least one configured server.
 */
export async function listPlexShareUsers(): Promise<PlexShareUser[]> {
  return (await listPlexAccounts()).filter((u) => u.plexServerIds.length > 0);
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
