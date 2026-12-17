import PlexAPI from '@server/api/plexapi';
import { ApiErrorCode } from '@server/constants/error';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import {
  getAdditionalPlexServer,
  loadAdditionalServerOwner,
  nextPlexServerId,
  removeAdditionalPlexServer,
  removePlexServerKeysFromMedia,
} from '@server/lib/plexServers';
import type { AdditionalPlexServer, Library } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { Router } from 'express';
import { In } from 'typeorm';
import { z } from 'zod';
import { listOwnedPlexDevices } from '.';

const plexServerRoutes = Router();

const serverBodySchema = z.object({
  ip: z.string().min(1),
  port: z.number().int().positive(),
  useSsl: z.boolean().optional(),
  webAppUrl: z.string().optional(),
});

const libraryUpdateSchema = z.object({
  enabled: z.boolean(),
});

type ServerConnection = z.infer<typeof serverBodySchema>;

/** Connects to the server with the token and reads name and machine id. */
async function probeServer(
  plexToken: string,
  connection: ServerConnection
): Promise<{ name: string; machineId: string; api: PlexAPI }> {
  const api = new PlexAPI({
    plexToken,
    plexSettings: {
      name: '',
      ip: connection.ip,
      port: connection.port,
      useSsl: connection.useSsl,
      libraries: [],
    },
  });
  const { MediaContainer } = await api.getStatus();

  if (!MediaContainer?.machineIdentifier) {
    throw new Error('Server not found');
  }

  return {
    name: MediaContainer.friendlyName,
    machineId: MediaContainer.machineIdentifier,
    api,
  };
}

function isKnownMachineId(machineId: string, exceptServerId?: number) {
  const settings = getSettings();

  return (
    settings.plex.machineId === machineId ||
    settings.plexServers.some(
      (s) => s.machineId === machineId && s.id !== exceptServerId
    )
  );
}

plexServerRoutes.get('/', async (_req, res) => {
  const servers = getSettings().plexServers;
  const owners = servers.length
    ? await getRepository(User).find({
        where: { id: In(servers.map((s) => s.ownerUserId)) },
      })
    : [];

  return res.status(200).json(
    servers.map((server) => {
      const owner = owners.find((u) => u.id === server.ownerUserId);

      return {
        ...server,
        owner: owner ? { id: owner.id, displayName: owner.displayName } : null,
      };
    })
  );
});

plexServerRoutes.get('/devices', async (req, res, next) => {
  if (!req.user) {
    return next({ status: 500, message: 'User missing from request.' });
  }

  try {
    const admin = await getRepository(User).findOne({
      select: { id: true, plexToken: true },
      where: { id: req.user.id },
    });

    if (!admin?.plexToken) {
      return next({ status: 400, message: 'PLEX_ACCOUNT_NOT_LINKED' });
    }

    return res.status(200).json(await listOwnedPlexDevices(admin.plexToken));
  } catch (e) {
    logger.error('Something went wrong retrieving Plex server list', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve Plex server list.',
    });
  }
});

plexServerRoutes.post('/', async (req, res, next) => {
  const bodyResult = serverBodySchema.safeParse(req.body);
  if (!bodyResult.success) {
    return next({ status: 400, message: 'Invalid request body.' });
  }
  if (!req.user) {
    return next({ status: 500, message: 'User missing from request.' });
  }

  const settings = getSettings();
  const userRepository = getRepository(User);

  const admin = await userRepository.findOne({
    select: { id: true, plexToken: true },
    where: { id: req.user.id },
  });
  if (!admin?.plexToken) {
    return next({ status: 400, message: 'PLEX_ACCOUNT_NOT_LINKED' });
  }

  try {
    const { name, machineId, api } = await probeServer(
      admin.plexToken,
      bodyResult.data
    );

    if (isKnownMachineId(machineId)) {
      return next({ status: 409, message: 'PLEX_SERVER_EXISTS' });
    }

    const libraries = await api.fetchSyncedLibraries([]);

    const server: AdditionalPlexServer = {
      id: nextPlexServerId(),
      name,
      machineId,
      ip: bodyResult.data.ip,
      port: bodyResult.data.port,
      useSsl: bodyResult.data.useSsl,
      webAppUrl: bodyResult.data.webAppUrl,
      libraries,
      ownerUserId: admin.id,
    };

    settings.plexServers = [...settings.plexServers, server];
    await settings.save();
    await userRepository.update({ id: admin.id }, { plexServerId: server.id });

    return res.status(201).json(server);
  } catch (e) {
    logger.error('Something went wrong adding an additional Plex server', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({ status: 500, message: 'Unable to connect to Plex.' });
  }
});

/**
 * Resolves the server for :id and its owner's token. Calls next() with the
 * error and returns null when something is missing.
 */
async function loadServerWithToken(
  id: string,
  next: (err: { status: number; message: string }) => void
): Promise<{ server: AdditionalPlexServer; plexToken: string } | null> {
  const server = getAdditionalPlexServer(Number(id));
  if (!server) {
    next({ status: 404, message: 'Plex server not found.' });
    return null;
  }

  const owner = await loadAdditionalServerOwner(server);
  if (!owner?.plexToken) {
    next({ status: 400, message: 'PLEX_ACCOUNT_NOT_LINKED' });
    return null;
  }

  return { server, plexToken: owner.plexToken };
}

plexServerRoutes.put('/:id', async (req, res, next) => {
  const bodyResult = serverBodySchema.safeParse(req.body);
  if (!bodyResult.success) {
    return next({ status: 400, message: 'Invalid request body.' });
  }

  const loaded = await loadServerWithToken(req.params.id, next);
  if (!loaded) {
    return;
  }
  const { server, plexToken } = loaded;

  try {
    const { name, machineId, api } = await probeServer(
      plexToken,
      bodyResult.data
    );

    if (isKnownMachineId(machineId, server.id)) {
      return next({ status: 409, message: 'PLEX_SERVER_EXISTS' });
    }

    // Another machine: its rating keys and libraries mean nothing here.
    const machineChanged = machineId !== server.machineId;
    let libraries: Library[] | undefined;
    if (machineChanged) {
      libraries = await api.fetchSyncedLibraries([]);
      await removePlexServerKeysFromMedia(server.id);
    }

    // Look the entry up again: it may have been removed or replaced meanwhile.
    const current = getAdditionalPlexServer(server.id);
    if (!current) {
      return next({ status: 404, message: 'Plex server not found.' });
    }

    Object.assign(current, {
      name,
      machineId,
      ip: bodyResult.data.ip,
      port: bodyResult.data.port,
      useSsl: bodyResult.data.useSsl,
      webAppUrl: bodyResult.data.webAppUrl,
      ...(libraries ? { libraries } : {}),
    });
    await getSettings().save();

    return res.status(200).json(current);
  } catch (e) {
    logger.error('Something went wrong updating an additional Plex server', {
      label: 'API',
      serverId: server.id,
      errorMessage: e.message,
    });
    return next({ status: 500, message: 'Unable to connect to Plex.' });
  }
});

plexServerRoutes.delete('/:id', async (req, res, next) => {
  const server = getAdditionalPlexServer(Number(req.params.id));
  if (!server) {
    return next({ status: 404, message: 'Plex server not found.' });
  }

  await removeAdditionalPlexServer(server.id);

  return res.status(204).send();
});

plexServerRoutes.post('/:id/library/sync', async (req, res, next) => {
  const loaded = await loadServerWithToken(req.params.id, next);
  if (!loaded) {
    return;
  }
  const { server, plexToken } = loaded;

  try {
    const api = new PlexAPI({
      plexToken,
      plexSettings: {
        name: server.name,
        ip: server.ip,
        port: server.port,
        useSsl: server.useSsl,
        libraries: [],
      },
    });
    const libraries: Library[] = await api.fetchSyncedLibraries(
      server.libraries
    );

    // Look the entry up again: it may have been removed or replaced meanwhile.
    const current = getAdditionalPlexServer(server.id);
    if (!current) {
      return next({ status: 404, message: 'Plex server not found.' });
    }

    current.libraries = libraries;
    await getSettings().save();

    return res.status(200).json(current.libraries);
  } catch (e) {
    logger.error('Something went wrong syncing Plex libraries', {
      label: 'API',
      serverId: server.id,
      errorMessage: e.message,
    });
    return next({
      status: e.statusCode ?? 500,
      message: e.errorCode ?? ApiErrorCode.Unknown,
    });
  }
});

plexServerRoutes.put('/:id/library/:libraryId', async (req, res, next) => {
  const bodyResult = libraryUpdateSchema.safeParse(req.body);
  if (!bodyResult.success) {
    return next({ status: 400, message: 'Invalid request body.' });
  }

  const server = getAdditionalPlexServer(Number(req.params.id));
  if (!server) {
    return next({ status: 404, message: 'Plex server not found.' });
  }

  const library = server.libraries.find((l) => l.id === req.params.libraryId);
  if (!library) {
    return next({ status: 404, message: 'Library does not exist.' });
  }

  library.enabled = bodyResult.data.enabled;
  await getSettings().save();

  return res.status(200).json(library);
});

export default plexServerRoutes;
