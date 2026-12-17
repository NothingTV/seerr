import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import PlexAPI from '@server/api/plexapi';
import PlexTvAPI from '@server/api/plextv';
import { MediaStatus, MediaType } from '@server/constants/media';
import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import userRoutes from '@server/routes/user';
import { setupTestDb } from '@server/test/db';
import { seedManagerAndAdmin } from '@server/test/users';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import settingsRoutes from '.';

const MACHINES: Record<string, string> = {
  'http://primary:32400': 'M-PRIMARY',
  'http://extra-a:32400': 'M-A',
  'http://extra-b:32400': 'M-B',
  'http://extra-c:32400': 'M-C',
};

let app: Express;

before(() => {
  app = express();
  app.use(express.json());
  app.use(session({ secret: 's', resave: false, saveUninitialized: false }));
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/settings', isAuthenticated(Permission.ADMIN), settingsRoutes);
  app.use('/user', isAuthenticated(), userRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
});

setupTestDb();

async function loginAs(email: string) {
  const settings = getSettings();
  settings.main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

const serverA = { ip: 'extra-a', port: 32400 };
const serverB = { ip: 'extra-b', port: 32400 };
const serverC = { ip: 'extra-c', port: 32400 };

beforeEach(async () => {
  const settings = getSettings();
  settings.plex = { ...settings.plex, machineId: 'M-PRIMARY', name: 'Primary' };
  settings.plexServers = [];
  settings.plexServerSeq = 0;

  mock.method(PlexAPI.prototype, 'getStatus', async function (this: unknown) {
    const baseUrl = (this as { baseUrl: string }).baseUrl;
    return {
      MediaContainer: {
        machineIdentifier: MACHINES[baseUrl],
        friendlyName: `Name ${MACHINES[baseUrl]}`,
      },
    };
  });
  mock.method(PlexAPI.prototype, 'getLibraries', async () => [
    { key: '1', title: 'Movies', type: 'movie', agent: 'tv.plex.agents.movie' },
    { key: '2', title: 'Shows', type: 'show', agent: 'tv.plex.agents.series' },
    { key: '3', title: 'Photos', type: 'photo', agent: 'x' },
  ]);

  const repo = getRepository(User);
  const admin = await repo.findOneOrFail({ where: { id: 1 } });
  admin.plexToken = 'tok-admin';
  await repo.save(admin);
  await seedManagerAndAdmin();
});

afterEach(() => {
  mock.restoreAll();
  const settings = getSettings();
  settings.plexServers = [];
  settings.plexServerSeq = 0;
  settings.plex = { ...settings.plex, machineId: '', name: '' };
});

describe('POST /settings/plex/servers', () => {
  it('adds a server owned by the logged in admin', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/plex/servers').send(serverA);

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.id, 1);
    assert.strictEqual(res.body.ownerUserId, 1);
    assert.strictEqual(res.body.machineId, 'M-A');
    assert.deepEqual(
      res.body.libraries.map((l: { id: string; enabled: boolean }) => [
        l.id,
        l.enabled,
      ]),
      [
        ['1', false],
        ['2', false],
      ]
    );
    assert.strictEqual(getSettings().plexServers.length, 1);
    const admin = await getRepository(User).findOneOrFail({ where: { id: 1 } });
    assert.strictEqual(admin.plexServerId, 1);
  });

  it('answers 400 PLEX_ACCOUNT_NOT_LINKED without a plex token', async () => {
    const repo = getRepository(User);
    const admin = await repo.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = null;
    await repo.save(admin);

    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/plex/servers').send(serverA);

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'PLEX_ACCOUNT_NOT_LINKED');
    assert.strictEqual(getSettings().plexServers.length, 0);
  });

  it('answers 409 for the primary server and for a duplicate', async () => {
    const agent = await loginAs('admin@seerr.dev');

    const primary = await agent
      .post('/settings/plex/servers')
      .send({ ip: 'primary', port: 32400 });
    assert.strictEqual(primary.status, 409);
    assert.strictEqual(primary.body.message, 'PLEX_SERVER_EXISTS');

    assert.strictEqual(
      (await agent.post('/settings/plex/servers').send(serverA)).status,
      201
    );
    const again = await agent.post('/settings/plex/servers').send(serverA);
    assert.strictEqual(again.status, 409);
    assert.strictEqual(getSettings().plexServers.length, 1);
  });

  it('answers 500 when the server is unreachable', async () => {
    mock.method(PlexAPI.prototype, 'getStatus', async () => {
      throw new Error('ECONNREFUSED');
    });
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/plex/servers').send(serverA);

    assert.strictEqual(res.status, 500);
    assert.strictEqual(res.body.message, 'Unable to connect to Plex.');
    assert.strictEqual(getSettings().plexServers.length, 0);
  });

  it('is forbidden for non-admins', async () => {
    const agent = await loginAs('demo@seerr.dev');
    assert.strictEqual((await agent.get('/settings/plex/servers')).status, 403);
  });
});

describe('GET /settings/plex/servers/devices', () => {
  it('answers 400 PLEX_ACCOUNT_NOT_LINKED for an admin without a plex token', async () => {
    const repo = getRepository(User);
    const admin = await repo.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = null;
    await repo.save(admin);
    const getDevices = mock.method(
      PlexTvAPI.prototype,
      'getDevices',
      async () => []
    );

    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.get('/settings/plex/servers/devices');

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'PLEX_ACCOUNT_NOT_LINKED');
    assert.strictEqual(getDevices.mock.callCount(), 0);
  });

  it("lists the devices of the logged in admin's plex account", async () => {
    const tokens: string[] = [];
    mock.method(
      PlexTvAPI.prototype,
      'getDevices',
      async function (this: { authToken: string }) {
        tokens.push(this.authToken);
        return [];
      }
    );

    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.get('/settings/plex/servers/devices');

    assert.strictEqual(res.status, 200);
    assert.deepEqual(res.body, []);
    assert.deepEqual(tokens, ['tok-admin']);
  });
});

describe('PUT /settings/plex/servers/:id', () => {
  it('updates the connection, 404 for unknown id, 409 for a taken machine id', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    await agent.post('/settings/plex/servers').send(serverB);

    const same = await agent.put('/settings/plex/servers/1').send(serverA);
    assert.strictEqual(same.status, 200);

    const taken = await agent.put('/settings/plex/servers/1').send(serverB);
    assert.strictEqual(taken.status, 409);

    const unknown = await agent.put('/settings/plex/servers/9').send(serverA);
    assert.strictEqual(unknown.status, 404);
  });

  it('answers 400 PLEX_ACCOUNT_NOT_LINKED when the owner is gone', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    getSettings().plexServers[0].ownerUserId = 9999;

    const res = await agent.put('/settings/plex/servers/1').send(serverA);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'PLEX_ACCOUNT_NOT_LINKED');

    const sync = await agent.post('/settings/plex/servers/1/library/sync');
    assert.strictEqual(sync.status, 400);
  });

  it('drops media keys and resets libraries when the machine changes', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    await agent
      .put('/settings/plex/servers/1/library/1')
      .send({ enabled: true });
    const mediaRepo = getRepository(Media);
    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1,
        status: MediaStatus.AVAILABLE,
        plexServerKeys: { 1: { ratingKey: '7' }, 2: { ratingKey: '8' } },
      })
    );

    const same = await agent.put('/settings/plex/servers/1').send(serverA);
    assert.strictEqual(same.status, 200);
    assert.deepEqual(
      (await mediaRepo.findOneOrFail({ where: { id: media.id } }))
        .plexServerKeys,
      { 1: { ratingKey: '7' }, 2: { ratingKey: '8' } }
    );
    assert.strictEqual(getSettings().plexServers[0].libraries[0].enabled, true);

    const moved = await agent.put('/settings/plex/servers/1').send(serverC);
    assert.strictEqual(moved.status, 200);
    assert.strictEqual(moved.body.machineId, 'M-C');
    assert.deepEqual(
      (await mediaRepo.findOneOrFail({ where: { id: media.id } }))
        .plexServerKeys,
      { 2: { ratingKey: '8' } }
    );
    assert.deepEqual(
      getSettings().plexServers[0].libraries.map((l) => [l.id, l.enabled]),
      [
        ['1', false],
        ['2', false],
      ]
    );
  });

  it('answers 404 when the server is removed while it is probed', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    mock.method(PlexAPI.prototype, 'getStatus', async () => {
      getSettings().plexServers = [];
      return {
        MediaContainer: { machineIdentifier: 'M-A', friendlyName: 'A' },
      };
    });

    const res = await agent.put('/settings/plex/servers/1').send(serverA);

    assert.strictEqual(res.status, 404);
    assert.strictEqual(getSettings().plexServers.length, 0);
  });

  it('applies the edit to the current entry when the list was replaced meanwhile', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    mock.method(PlexAPI.prototype, 'getStatus', async () => {
      const settings = getSettings();
      settings.plexServers = settings.plexServers.map((s) => ({ ...s }));
      return {
        MediaContainer: { machineIdentifier: 'M-A', friendlyName: 'A' },
      };
    });

    const res = await agent
      .put('/settings/plex/servers/1')
      .send({ ...serverA, webAppUrl: 'https://a.example' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(
      getSettings().plexServers[0].webAppUrl,
      'https://a.example'
    );
  });
});

describe('DELETE /settings/plex/servers/:id', () => {
  it('removes the server, its media keys and user assignments', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);

    const mediaRepo = getRepository(Media);
    const both = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1,
        status: MediaStatus.AVAILABLE,
        plexServerKeys: { 1: { ratingKey: '7' }, 2: { ratingKey: '8' } },
      })
    );
    const only = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 2,
        status: MediaStatus.AVAILABLE,
        plexServerKeys: { 1: { ratingKey: '9' } },
      })
    );
    const untouched = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 3,
        status: MediaStatus.AVAILABLE,
      })
    );
    const userRepo = getRepository(User);
    const onPrimary = await userRepo.save(
      new User({
        email: 'p@x.dev',
        userType: UserType.PLEX,
        avatar: '',
        plexServerId: 0,
      })
    );

    const res = await agent.delete('/settings/plex/servers/1');
    assert.strictEqual(res.status, 204);
    assert.strictEqual(getSettings().plexServers.length, 0);

    assert.deepEqual(
      (await mediaRepo.findOneOrFail({ where: { id: both.id } }))
        .plexServerKeys,
      { 2: { ratingKey: '8' } }
    );
    assert.strictEqual(
      (await mediaRepo.findOneOrFail({ where: { id: only.id } }))
        .plexServerKeys,
      null
    );
    assert.ok(
      !(await mediaRepo.findOneOrFail({ where: { id: untouched.id } }))
        .plexServerKeys
    );
    assert.strictEqual(
      (await userRepo.findOneOrFail({ where: { id: 1 } })).plexServerId,
      null
    );
    assert.strictEqual(
      (await userRepo.findOneOrFail({ where: { id: onPrimary.id } }))
        .plexServerId,
      0
    );

    assert.strictEqual(
      (await agent.delete('/settings/plex/servers/1')).status,
      404
    );

    const next = await agent.post('/settings/plex/servers').send(serverB);
    assert.strictEqual(next.body.id, 2);
  });

  it('keeps the server listed when the cleanup fails, so DELETE can be retried', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    const mediaRepo = getRepository(Media);
    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1,
        status: MediaStatus.AVAILABLE,
        plexServerKeys: { 1: { ratingKey: '7' } },
      })
    );
    const remove = mock.method(Media.prototype, 'removePlexServerKeys', () => {
      throw new Error('database is locked');
    });

    const failed = await agent.delete('/settings/plex/servers/1');
    assert.strictEqual(failed.status, 500);
    assert.strictEqual(getSettings().plexServers.length, 1);
    assert.strictEqual(
      (await agent.get('/settings/plex/servers')).body.length,
      1
    );

    remove.mock.restore();
    const retried = await agent.delete('/settings/plex/servers/1');
    assert.strictEqual(retried.status, 204);
    assert.strictEqual(getSettings().plexServers.length, 0);
    assert.strictEqual(
      (await mediaRepo.findOneOrFail({ where: { id: media.id } }))
        .plexServerKeys,
      null
    );
  });
});

describe('PUT /settings/plex/servers/:id/library/:libraryId', () => {
  it('toggles only the given library and validates the body', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);

    const ok = await agent
      .put('/settings/plex/servers/1/library/2')
      .send({ enabled: true });
    assert.strictEqual(ok.status, 200);
    assert.deepEqual(
      getSettings().plexServers[0].libraries.map((l) => [l.id, l.enabled]),
      [
        ['1', false],
        ['2', true],
      ]
    );

    const bad = await agent.put('/settings/plex/servers/1/library/2').send({});
    assert.strictEqual(bad.status, 400);
  });

  it('syncs libraries keeping enabled flags', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    await agent
      .put('/settings/plex/servers/1/library/1')
      .send({ enabled: true });

    const res = await agent.post('/settings/plex/servers/1/library/sync');
    assert.strictEqual(res.status, 200);
    assert.deepEqual(
      res.body.map((l: { id: string; enabled: boolean }) => [l.id, l.enabled]),
      [
        ['1', true],
        ['2', false],
      ]
    );
  });
});

describe('POST /settings/plex/servers/:id/library/sync', () => {
  it('answers 404 when the server is removed while libraries are fetched', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);
    mock.method(PlexAPI.prototype, 'getLibraries', async () => {
      getSettings().plexServers = [];
      return [];
    });

    const res = await agent.post('/settings/plex/servers/1/library/sync');

    assert.strictEqual(res.status, 404);
    assert.strictEqual(getSettings().plexServers.length, 0);
  });
});

describe('GET /settings/plex/servers', () => {
  it('lists servers with owner', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/plex/servers').send(serverA);

    const res = await agent.get('/settings/plex/servers');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body[0].owner.id, 1);
    assert.ok(res.body[0].owner.displayName);
  });
});

describe('DELETE /user/:id', () => {
  it('refuses to delete the owner of an additional server', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const owner = await getRepository(User).save(
      new User({
        email: 'owner@x.dev',
        userType: UserType.LOCAL,
        avatar: '',
        plexToken: 'tok-owner',
      })
    );
    await agent.post('/settings/plex/servers').send(serverA);
    getSettings().plexServers[0].ownerUserId = owner.id;

    const res = await agent.delete(`/user/${owner.id}`);
    assert.strictEqual(res.status, 400);
    assert.ok(await getRepository(User).findOne({ where: { id: owner.id } }));
  });
});
