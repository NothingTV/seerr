import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import JellyfinAPI from '@server/api/jellyfin';
import PlexTvAPI from '@server/api/plextv';
import { MediaServerType } from '@server/constants/server';
import { UserType, maskedToken } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import { setupTestDb } from '@server/test/db';
import { seedUserSettings } from '@server/test/userSettings';
import { permissionsOf, seedManagerAndAdmin } from '@server/test/users';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import userRoutes from '.';

const defaultAuthenticateResponse = {
  User: {
    Id: 'jf-link-user-001',
    Name: 'linkeduser',
    ServerId: 'server-1',
    Policy: { IsAdministrator: false },
  },
  AccessToken: 'fake-qc-access-token',
};

const authenticateQCMock = mock.method(
  JellyfinAPI.prototype,
  'authenticateQuickConnect',
  async () => ({ ...defaultAuthenticateResponse })
);

let app: Express;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/user', isAuthenticated(), userRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res
        .status(err.status ?? 500)
        .json({ status: err.status ?? 500, message: err.message });
    }
  );
  return app;
}

before(async () => {
  app = createApp();
});

setupTestDb();

function configureJellyfin() {
  const settings = getSettings();
  settings.main.mediaServerType = MediaServerType.JELLYFIN;
  settings.jellyfin.ip = 'localhost';
  settings.jellyfin.port = 8096;
  settings.jellyfin.useSsl = false;
  settings.jellyfin.urlBase = '';
}

async function loginAs(email: string, password: string) {
  const settings = getSettings();
  settings.main.localLogin = true;

  const agent = request.agent(app);
  const res = await agent.post('/auth/local').send({ email, password });

  assert.strictEqual(res.status, 200);
  return { agent, userId: res.body.id as number };
}

describe('POST /user/:id/settings/linked-accounts/jellyfin/quickconnect', () => {
  beforeEach(() => {
    authenticateQCMock.mock.resetCalls();
    authenticateQCMock.mock.mockImplementation(async () => ({
      ...defaultAuthenticateResponse,
    }));
    configureJellyfin();
  });

  it('links the account when the media server is Jellyfin', async () => {
    const { agent, userId } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${userId}/settings/linked-accounts/jellyfin/quickconnect`)
      .send({ secret: 'abc123def456abc123def456' });

    assert.strictEqual(res.status, 204);
    assert.strictEqual(authenticateQCMock.mock.callCount(), 1);

    const user = await getRepository(User).findOneOrFail({
      where: { id: userId },
    });
    assert.strictEqual(user.jellyfinUserId, 'jf-link-user-001');
    assert.strictEqual(user.userType, UserType.JELLYFIN);
  });

  it('returns 403 when the media server is Emby', async () => {
    const { agent, userId } = await loginAs('demo@seerr.dev', 'test1234');
    getSettings().main.mediaServerType = MediaServerType.EMBY;

    const res = await agent
      .post(`/user/${userId}/settings/linked-accounts/jellyfin/quickconnect`)
      .send({ secret: 'abc123def456abc123def456' });

    assert.strictEqual(res.status, 403);
    assert.strictEqual(authenticateQCMock.mock.callCount(), 0);

    const user = await getRepository(User).findOneOrFail({
      where: { id: userId },
    });
    assert.strictEqual(user.jellyfinUserId, null);
  });
});

describe('POST /user/:id/settings/permissions', () => {
  it('stops a manager from removing admin from another admin', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const { agent } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${otherAdmin.id}/settings/permissions`)
      .send({ permissions: Permission.REQUEST });

    assert.strictEqual(res.status, 403);
    assert.strictEqual(await permissionsOf(otherAdmin.id), Permission.ADMIN);
  });
});

describe('/user/:id/settings/notifications', () => {
  it('masks saved tokens but returns the PGP public key', async () => {
    const user = await seedUserSettings('demo@seerr.dev');
    const { agent } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent.get(`/user/${user.id}/settings/notifications`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.pushbulletAccessToken, maskedToken);
    assert.strictEqual(res.body.pushoverApplicationToken, maskedToken);
    assert.strictEqual(res.body.pushoverUserKey, maskedToken);
    assert.strictEqual(res.body.pgpKey, 'test-pgp-key');
  });

  it('keeps the stored tokens when the masked values are posted back', async () => {
    const user = await seedUserSettings('demo@seerr.dev');
    const { agent } = await loginAs('demo@seerr.dev', 'test1234');

    // Same round trip as the UI: load the settings, then save them unchanged
    const current = await agent.get(`/user/${user.id}/settings/notifications`);
    const res = await agent
      .post(`/user/${user.id}/settings/notifications`)
      .send(current.body);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.pushoverUserKey, maskedToken);
    const { settings } = await getRepository(User).findOneOrFail({
      where: { id: user.id },
    });
    assert.strictEqual(
      settings?.pushbulletAccessToken,
      'test-pushbullet-token'
    );
    assert.strictEqual(
      settings?.pushoverApplicationToken,
      'test-pushover-app-token'
    );
    assert.strictEqual(settings?.pushoverUserKey, 'test-pushover-user-key');
    assert.strictEqual(settings?.pgpKey, 'test-pgp-key');
  });
});

describe('POST /user/:id/settings/main', () => {
  it("stops a manager from changing an admin's email", async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const { agent } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${otherAdmin.id}/settings/main`)
      .send({ username: 'admin2', email: 'new@example.com' });

    assert.strictEqual(res.status, 403);
    const user = await getRepository(User).findOneOrFail({
      where: { id: otherAdmin.id },
    });
    assert.strictEqual(user.email, 'admin2@seerr.dev');
  });

  it("lets the owner change an admin's email", async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${otherAdmin.id}/settings/main`)
      .send({ username: 'admin2', email: 'new@example.com' });

    assert.strictEqual(res.status, 200);
    const user = await getRepository(User).findOneOrFail({
      where: { id: otherAdmin.id },
    });
    assert.strictEqual(user.email, 'new@example.com');
  });
});

describe('POST /user/:id/settings/password', () => {
  async function passwordUnchanged(userId: number) {
    const user = await getRepository(User).findOneOrFail({
      select: ['id', 'password'],
      where: { id: userId },
    });
    return user.passwordMatch('test1234');
  }

  it('rejects a wrong current password', async () => {
    const { agent, userId } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${userId}/settings/password`)
      .send({ currentPassword: 'wrong-password', newPassword: 'new-password' });

    assert.strictEqual(res.status, 403);
    assert.ok(await passwordUnchanged(userId));
  });

  it('rejects a missing current password', async () => {
    const { agent, userId } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${userId}/settings/password`)
      .send({ newPassword: 'new-password' });

    assert.strictEqual(res.status, 403);
    assert.ok(await passwordUnchanged(userId));
  });

  it('stops a manager from demoting an admin to reset their password', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const { agent } = await loginAs('demo@seerr.dev', 'test1234');

    const demote = await agent
      .post(`/user/${otherAdmin.id}/settings/permissions`)
      .send({ permissions: Permission.REQUEST });
    const reset = await agent
      .post(`/user/${otherAdmin.id}/settings/password`)
      .send({ newPassword: 'takeover1234' });

    assert.strictEqual(demote.status, 403);
    assert.strictEqual(reset.status, 403);
    const user = await getRepository(User).findOneOrFail({
      select: ['id', 'password'],
      where: { id: otherAdmin.id },
    });
    assert.ok(!user.password);
  });

  it('lets the owner demote an admin and reset their password', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const demote = await agent
      .post(`/user/${otherAdmin.id}/settings/permissions`)
      .send({ permissions: Permission.REQUEST });
    const reset = await agent
      .post(`/user/${otherAdmin.id}/settings/password`)
      .send({ newPassword: 'reset12345' });

    assert.strictEqual(demote.status, 200);
    assert.strictEqual(reset.status, 204);
    const user = await getRepository(User).findOneOrFail({
      select: ['id', 'password'],
      where: { id: otherAdmin.id },
    });
    assert.ok(await user.passwordMatch('reset12345'));
  });
});

describe('plexServerId in /user/:id/settings/main', () => {
  const baseBody = { username: 'demo', email: 'demo@seerr.dev' };

  beforeEach(() => {
    const settings = getSettings();
    settings.plexServers = [
      {
        id: 1,
        name: 'Second',
        machineId: 'machine-2',
        ip: '127.0.0.1',
        port: 32400,
        libraries: [],
        ownerUserId: 1,
      },
    ];
  });

  async function demoUserId() {
    const user = await getRepository(User).findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });
    return user.id;
  }

  async function storedServerId(id: number) {
    const user = await getRepository(User).findOneOrFail({ where: { id } });
    return user.plexServerId;
  }

  it('lets an admin set an existing additional server', async () => {
    const id = await demoUserId();
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${id}/settings/main`)
      .send({ ...baseBody, plexServerId: 1 });
    const get = await agent.get(`/user/${id}/settings/main`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await storedServerId(id), 1);
    assert.strictEqual(get.body.plexServerId, 1);
  });

  it('lets an admin clear the home server with null', async () => {
    const id = await demoUserId();
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${id}/settings/main`)
      .send({ ...baseBody, plexServerId: null });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await storedServerId(id), null);
  });

  it('lets an admin set the primary server with 0', async () => {
    const id = await demoUserId();
    await getRepository(User).update({ id }, { plexServerId: 1 });
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${id}/settings/main`)
      .send({ ...baseBody, plexServerId: 0 });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await storedServerId(id), 0);
  });

  it('rejects a server id that is not an integer', async () => {
    const id = await demoUserId();
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    for (const plexServerId of ['1', 1.5]) {
      const res = await agent
        .post(`/user/${id}/settings/main`)
        .send({ ...baseBody, plexServerId });
      assert.strictEqual(res.status, 400, `plexServerId ${plexServerId}`);
    }
    assert.strictEqual(await storedServerId(id), 0);
  });

  it('rejects an unknown server id', async () => {
    const id = await demoUserId();
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${id}/settings/main`)
      .send({ ...baseBody, plexServerId: 5 });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(await storedServerId(id), 0);
  });

  it('ignores plexServerId from a non-admin', async () => {
    const id = await demoUserId();
    const { agent } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${id}/settings/main`)
      .send({ ...baseBody, plexServerId: 1 });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await storedServerId(id), 0);
  });

  it('keeps the value when the body has no plexServerId', async () => {
    const id = await demoUserId();
    await getRepository(User).update({ id }, { plexServerId: 1 });
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent.post(`/user/${id}/settings/main`).send(baseBody);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await storedServerId(id), 1);
  });
});

describe('/user/:id/settings/linked-accounts/plex with additional servers', () => {
  let ownerId: number;

  beforeEach(async () => {
    const settings = getSettings();
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };

    const userRepository = getRepository(User);
    await userRepository.update({ id: 1 }, { plexToken: 'tok-admin' });
    const owner = await userRepository.save(
      new User({
        email: 'owner@x.dev',
        plexId: 900,
        plexToken: 'tok-owner',
        userType: UserType.PLEX,
        avatar: '',
      })
    );
    ownerId = owner.id;
    settings.plexServers = [
      {
        id: 1,
        name: 'Second',
        machineId: 'S',
        ip: '127.0.0.1',
        port: 32400,
        libraries: [],
        ownerUserId: owner.id,
      },
    ];

    mock.method(PlexTvAPI.prototype, 'getUser', async () => ({
      id: 777,
      email: 'demo@seerr.dev',
      username: 'demo-plex',
      authToken: 'tok-demo',
    }));
  });

  afterEach(() => {
    mock.restoreAll();
    const settings = getSettings();
    settings.plexServers = [];
    settings.plex = { ...settings.plex, machineId: '', name: '' };
  });

  function sharesOn(machineByToken: Record<string, string[]>) {
    mock.method(
      PlexTvAPI.prototype,
      'getUsers',
      async function (this: { authToken: string }) {
        return {
          MediaContainer: {
            User: [
              {
                $: { id: '777' },
                Server: (machineByToken[this.authToken] ?? []).map((m) => ({
                  $: { machineIdentifier: m },
                })),
              },
            ],
          },
        };
      }
    );
  }

  it('picks the home server the linked account has access to', async () => {
    sharesOn({ 'tok-owner': ['S'] });
    const { agent, userId } = await loginAs('demo@seerr.dev', 'test1234');
    assert.strictEqual(
      (await getRepository(User).findOneOrFail({ where: { id: userId } }))
        .plexServerId,
      0
    );

    const res = await agent
      .post(`/user/${userId}/settings/linked-accounts/plex`)
      .send({ authToken: 'tok-demo' });

    assert.strictEqual(res.status, 204);
    const user = await getRepository(User).findOneOrFail({
      where: { id: userId },
    });
    assert.strictEqual(user.plexId, 777);
    assert.strictEqual(user.plexServerId, 1);
  });

  it('keeps the home server when the account has access to no server', async () => {
    sharesOn({});
    const { agent, userId } = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .post(`/user/${userId}/settings/linked-accounts/plex`)
      .send({ authToken: 'tok-demo' });

    assert.strictEqual(res.status, 204);
    assert.strictEqual(
      (await getRepository(User).findOneOrFail({ where: { id: userId } }))
        .plexServerId,
      0
    );
  });

  it('refuses to unlink the owner of an additional server', async () => {
    const userRepository = getRepository(User);
    const owner = await userRepository.findOneOrFail({
      where: { id: ownerId },
    });
    await owner.setPassword('test1234');
    await userRepository.save(owner);
    const { agent } = await loginAs('admin@seerr.dev', 'test1234');

    const res = await agent.delete(
      `/user/${ownerId}/settings/linked-accounts/plex`
    );

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Remove the server first/);
    const after = await userRepository.findOneOrFail({
      select: { id: true, plexToken: true, plexId: true },
      where: { id: ownerId },
    });
    assert.strictEqual(after.plexToken, 'tok-owner');
    assert.strictEqual(after.plexId, 900);
  });
});
