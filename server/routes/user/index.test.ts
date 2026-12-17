import assert from 'node:assert/strict';
import { afterEach, before, describe, it, mock } from 'node:test';

import PlexTvAPI from '@server/api/plextv';
import TracearrAPI from '@server/api/tracearr';
import { MediaStatus, MediaType } from '@server/constants/media';
import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import { Watchlist } from '@server/entity/Watchlist';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import { setupTestDb } from '@server/test/db';
import {
  assertNoCredentials,
  seedUserSettings,
} from '@server/test/userSettings';
import { permissionsOf, seedManagerAndAdmin } from '@server/test/users';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import userRoutes from '.';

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

async function loginAs(email: string, password: string) {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent.post('/auth/local').send({ email, password });
    assert.strictEqual(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

describe('GET /user/:id/watchlist', () => {
  it('omits notification settings from every requestedBy in the page', async () => {
    const owner = await seedUserSettings('demo@seerr.dev');

    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 12345,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    await getRepository(Watchlist).save(
      new Watchlist({
        mediaType: MediaType.MOVIE,
        tmdbId: 12345,
        title: 'Watchlisted Movie',
        ratingKey: 'rk-12345',
        requestedBy: owner,
        media,
      })
    );

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.get(`/user/${owner.id}/watchlist`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results.length, 1);
    assert.ok(!('settings' in res.body.results[0].requestedBy));
    assertNoCredentials(res.body);
  });
});

describe('GET /user/:id', () => {
  it('still returns full settings to the user themselves', async () => {
    const owner = await seedUserSettings('demo@seerr.dev');

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get(`/user/${owner.id}`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.settings.pgpKey, 'test-pgp-key');
  });

  it('still returns full settings to a manage-users admin', async () => {
    const owner = await seedUserSettings('demo@seerr.dev');

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.get(`/user/${owner.id}`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.settings.pgpKey, 'test-pgp-key');
  });

  it('strips settings for an unrelated user', async () => {
    const admin = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    await seedUserSettings('admin@seerr.dev');

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get(`/user/${admin.id}`);

    assert.strictEqual(res.status, 200);
    assert.ok(!('settings' in res.body));
    assertNoCredentials(res.body);
  });
});

describe('PUT /user/:id', () => {
  it('stops a manager from removing admin from another admin', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const manager = await loginAs('demo@seerr.dev', 'test1234');

    const res = await manager
      .put(`/user/${otherAdmin.id}`)
      .send({ username: 'admin2', permissions: Permission.REQUEST });

    assert.strictEqual(res.status, 403);
    assert.strictEqual(await permissionsOf(otherAdmin.id), Permission.ADMIN);
  });

  it('stops a manager from changing their own permissions', async () => {
    const { manager } = await seedManagerAndAdmin();
    const agent = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent.put(`/user/${manager.id}`).send({
      username: 'demo',
      permissions: Permission.MANAGE_USERS | Permission.MANAGE_SETTINGS,
    });

    assert.strictEqual(res.status, 403);
    assert.strictEqual(
      await permissionsOf(manager.id),
      Permission.MANAGE_USERS
    );
  });

  it('lets a manager rename themselves', async () => {
    const { manager } = await seedManagerAndAdmin();
    const agent = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent
      .put(`/user/${manager.id}`)
      .send({ username: 'renamed', permissions: Permission.MANAGE_USERS });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.username, 'renamed');
  });

  it('lets the owner remove admin from another admin', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const owner = await loginAs('admin@seerr.dev', 'test1234');

    const res = await owner
      .put(`/user/${otherAdmin.id}`)
      .send({ username: 'admin2', permissions: Permission.REQUEST });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await permissionsOf(otherAdmin.id), Permission.REQUEST);
  });
});

describe('PUT /user', () => {
  it("skips admins and the caller in a manager's bulk edit", async () => {
    const { manager, otherAdmin } = await seedManagerAndAdmin();
    const regular = await getRepository(User).save(
      new User({
        email: 'regular@seerr.dev',
        permissions: Permission.REQUEST,
        avatar: '',
      })
    );
    const agent = await loginAs('demo@seerr.dev', 'test1234');

    const res = await agent.put('/user').send({
      ids: [otherAdmin.id, manager.id, regular.id].map(String),
      permissions: Permission.VOTE,
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await permissionsOf(otherAdmin.id), Permission.ADMIN);
    assert.strictEqual(
      await permissionsOf(manager.id),
      Permission.MANAGE_USERS
    );
    assert.strictEqual(await permissionsOf(regular.id), Permission.VOTE);
  });

  it('lets the owner bulk edit admins', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const owner = await loginAs('admin@seerr.dev', 'test1234');

    const res = await owner
      .put('/user')
      .send({ ids: [String(otherAdmin.id)], permissions: Permission.REQUEST });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await permissionsOf(otherAdmin.id), Permission.REQUEST);
  });
});

describe('DELETE /user/:id', () => {
  it('stops a manager from demoting an admin to delete them', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const manager = await loginAs('demo@seerr.dev', 'test1234');

    const demote = await manager
      .post(`/user/${otherAdmin.id}/settings/permissions`)
      .send({ permissions: Permission.REQUEST });
    const remove = await manager.delete(`/user/${otherAdmin.id}`);

    assert.strictEqual(demote.status, 403);
    assert.strictEqual(remove.status, 405);
    assert.ok(
      await getRepository(User).exists({ where: { id: otherAdmin.id } })
    );
  });

  it('lets the owner demote an admin and delete them', async () => {
    const { otherAdmin } = await seedManagerAndAdmin();
    const owner = await loginAs('admin@seerr.dev', 'test1234');

    const demote = await owner
      .post(`/user/${otherAdmin.id}/settings/permissions`)
      .send({ permissions: Permission.REQUEST });
    const remove = await owner.delete(`/user/${otherAdmin.id}`);

    assert.strictEqual(demote.status, 200);
    assert.strictEqual(remove.status, 200);
    assert.ok(
      !(await getRepository(User).exists({ where: { id: otherAdmin.id } }))
    );
  });
});

describe('POST /user/import-from-plex', () => {
  let failOwner = false;

  const plexUser = (id: string, email: string, machine: string) => ({
    $: { id, title: `T${id}`, username: `u${id}`, email, thumb: `th${id}` },
    Server: [{ $: { machineIdentifier: machine } }],
  });

  const shares: Record<string, ReturnType<typeof plexUser>[]> = {
    'tok-admin': [plexUser('600', 'p@x.dev', 'P')],
    'tok-owner': [plexUser('601', 's@x.dev', 'S')],
  };

  async function setup() {
    failOwner = false;
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };
    settings.plexServers = [
      {
        id: 1,
        name: 'S',
        machineId: 'S',
        ip: '127.0.0.1',
        port: 32400,
        libraries: [],
        ownerUserId: 0,
      },
    ];
    settings.plexServerSeq = 1;

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = 'tok-admin';
    await userRepository.save(admin);
    const owner = await userRepository.save(
      new User({
        email: 'owner@seerr.dev',
        plexId: 900,
        plexToken: 'tok-owner',
        avatar: '',
      })
    );
    settings.plexServers[0].ownerUserId = owner.id;

    mock.method(
      PlexTvAPI.prototype,
      'getUsers',
      async function (this: { authToken: string }) {
        if (this.authToken === 'tok-owner' && failOwner) {
          throw new Error('plex.tv down');
        }
        return { MediaContainer: { User: shares[this.authToken] } };
      }
    );

    await seedManagerAndAdmin();
    return loginAs('demo@seerr.dev', 'test1234');
  }

  afterEach(() => {
    mock.restoreAll();
    const settings = getSettings();
    settings.plexServers = [];
    settings.plexServerSeq = 0;
    settings.plex = { ...settings.plex, machineId: '', name: '' };
  });

  it('creates a user shared only on the additional server with plexServerId 1', async () => {
    const manager = await setup();

    const res = await manager
      .post('/user/import-from-plex')
      .send({ plexIds: ['601'] });

    assert.strictEqual(res.status, 201);
    const created = await getRepository(User).findOneOrFail({
      where: { plexId: 601 },
    });
    assert.strictEqual(created.plexServerId, 1);
    assert.ok(!(await getRepository(User).exists({ where: { plexId: 600 } })));
  });

  it('refreshes the home server of existing users', async () => {
    const manager = await setup();
    const userRepository = getRepository(User);
    await userRepository.save(
      new User({
        email: 's@x.dev',
        plexId: 601,
        plexServerId: null,
        userType: UserType.PLEX,
        avatar: '',
      })
    );
    await userRepository.save(
      new User({
        email: 'p@x.dev',
        plexId: 600,
        plexServerId: 0,
        userType: UserType.PLEX,
        avatar: '',
      })
    );

    const res = await manager.post('/user/import-from-plex').send();

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.refreshedUsers, 2);
    assert.strictEqual(
      (await userRepository.findOneOrFail({ where: { plexId: 601 } }))
        .plexServerId,
      1
    );
    assert.strictEqual(
      (await userRepository.findOneOrFail({ where: { plexId: 600 } }))
        .plexServerId,
      0
    );
  });

  it('keeps a configured home server when its owner fails and re-picks an unconfigured one', async () => {
    const manager = await setup();
    failOwner = true;
    shares['tok-admin'].push(plexUser('603', 'p3@x.dev', 'P'));
    const userRepository = getRepository(User);
    await userRepository.save(
      new User({
        email: 'p@x.dev',
        plexId: 600,
        plexServerId: 1,
        userType: UserType.PLEX,
        avatar: '',
      })
    );
    await userRepository.save(
      new User({
        email: 'p3@x.dev',
        plexId: 603,
        plexServerId: 7,
        userType: UserType.PLEX,
        avatar: '',
      })
    );

    const res = await manager.post('/user/import-from-plex').send();

    assert.strictEqual(res.status, 201);
    shares['tok-admin'].pop();
    const kept = await userRepository.findOneOrFail({ where: { plexId: 600 } });
    const repicked = await userRepository.findOneOrFail({
      where: { plexId: 603 },
    });
    assert.strictEqual(kept.plexServerId, 1);
    assert.strictEqual(repicked.plexServerId, 0);
  });

  it('still refreshes existing users that are not shared on a configured server', async () => {
    const manager = await setup();
    shares['tok-admin'].push(plexUser('602', 'x@x.dev', 'elsewhere'));
    try {
      const userRepository = getRepository(User);
      await userRepository.save(
        new User({
          email: 'x@x.dev',
          plexId: 602,
          plexServerId: null,
          plexUsername: 'old',
          userType: UserType.PLEX,
          avatar: '',
        })
      );

      const res = await manager.post('/user/import-from-plex').send();

      assert.strictEqual(res.status, 201);
      const refreshed = await userRepository.findOneOrFail({
        where: { plexId: 602 },
      });
      assert.strictEqual(refreshed.plexUsername, 'u602');
      assert.strictEqual(refreshed.plexServerId, null);
      assert.strictEqual(res.body.createdUsers.length, 2);
    } finally {
      shares['tok-admin'].pop();
    }
  });

  it('answers 500 when the only server cannot be listed', async () => {
    const manager = await setup();
    getSettings().plexServers = [];
    mock.restoreAll();
    mock.method(PlexTvAPI.prototype, 'getUsers', async () => {
      throw new Error('token expired');
    });

    const res = await manager.post('/user/import-from-plex').send();

    assert.strictEqual(res.status, 500);
  });

  it('still imports primary server users when the second owner fails', async () => {
    const manager = await setup();
    failOwner = true;

    const res = await manager.post('/user/import-from-plex').send();

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.createdUsers.length, 1);
    assert.strictEqual(
      (await getRepository(User).findOneOrFail({ where: { plexId: 600 } }))
        .plexServerId,
      0
    );
  });
});

describe('GET /user/:id/watch_data', () => {
  afterEach(() => {
    mock.restoreAll();
    getSettings().tracearr = {};
  });

  it('serves tracearr data when configured', async () => {
    getSettings().tracearr = {
      url: 'http://tracearr.internal.test',
      apiKey: 'test-key',
    };
    const owner = await seedUserSettings('demo@seerr.dev');
    owner.plexId = 7001;
    await getRepository(User).save(owner);
    mock.method(TracearrAPI.prototype, 'getUsers', async () => [
      {
        id: 'identity-a',
        username: 'name-a',
        email: null,
        plex_account_id: '7001',
        accounts: [],
      },
    ]);
    mock.method(TracearrAPI.prototype, 'getUserStats', async () => ({
      windows: { all_time: { plays: 42, watch_time_ms: 0 } },
    }));
    mock.method(TracearrAPI.prototype, 'getUserHistory', async () => []);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get(`/user/${owner.id}/watch_data`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.playCount, 42);
    assert.deepStrictEqual(res.body.recentlyWatched, []);
  });

  it('still uses tautulli when tracearr is not configured', async () => {
    const owner = await seedUserSettings('demo@seerr.dev');

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get(`/user/${owner.id}/watch_data`);

    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.body.message, 'Tautulli API not configured.');
  });
});
