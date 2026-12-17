import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import PlexTvAPI from '@server/api/plextv';
import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import { setupTestDb } from '@server/test/db';
import { seedManagerAndAdmin } from '@server/test/users';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import settingsRoutes from '.';

setupTestDb();

const plexUser = (id: string, email: string, machine: string) => ({
  $: { id, title: `T${id}`, username: `u${id}`, email, thumb: `th${id}` },
  Server: [{ $: { machineIdentifier: machine } }],
});

async function loginManager() {
  await seedManagerAndAdmin();

  const app = express();
  app.use(express.json());
  app.use(session({ secret: 's', resave: false, saveUninitialized: false }));
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/settings', isAuthenticated(), settingsRoutes);

  getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const login = await agent
    .post('/auth/local')
    .send({ email: 'demo@seerr.dev', password: 'test1234' });
  assert.strictEqual(login.status, 200);
  return agent;
}

describe('GET /settings/plex/users', () => {
  afterEach(() => {
    mock.restoreAll();
    const settings = getSettings();
    settings.plexServers = [];
    settings.plexServerSeq = 0;
    settings.plex = { ...settings.plex, machineId: '', name: '' };
  });

  it('returns only users not yet imported, with plexServerIds', async () => {
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };
    settings.plexServers = [];

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = 'tok-admin';
    await userRepository.save(admin);
    await userRepository.save(
      new User({
        email: 'imported@x.dev',
        plexId: 601,
        userType: UserType.PLEX,
        avatar: '',
      })
    );
    mock.method(PlexTvAPI.prototype, 'getUsers', async () => ({
      MediaContainer: {
        User: [
          plexUser('600', 'new@x.dev', 'P'),
          plexUser('601', 'imported@x.dev', 'P'),
        ],
      },
    }));
    const agent = await loginManager();

    const res = await agent.get('/settings/plex/users');

    assert.strictEqual(res.status, 200);
    assert.deepEqual(
      res.body.map((u: { id: string; plexServerIds: number[] }) => [
        u.id,
        u.plexServerIds,
      ]),
      [['600', [0]]]
    );
  });

  it('answers 500 when the only server cannot be listed', async () => {
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };
    settings.plexServers = [];

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = 'tok-admin';
    await userRepository.save(admin);
    mock.method(PlexTvAPI.prototype, 'getUsers', async () => {
      throw new Error('token expired');
    });
    const agent = await loginManager();

    const res = await agent.get('/settings/plex/users');

    assert.strictEqual(res.status, 500);
  });

  it('still lists the primary server when an additional owner fails', async () => {
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };
    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = 'tok-admin';
    await userRepository.save(admin);
    const owner = await userRepository.save(
      new User({
        email: 'owner@x.dev',
        plexId: 900,
        plexToken: 'tok-owner',
        avatar: '',
      })
    );
    settings.plexServers = [
      {
        id: 1,
        name: 'S',
        machineId: 'S',
        ip: '127.0.0.1',
        port: 32400,
        libraries: [],
        ownerUserId: owner.id,
      },
    ];
    mock.method(
      PlexTvAPI.prototype,
      'getUsers',
      async function (this: { authToken: string }) {
        if (this.authToken === 'tok-owner') {
          throw new Error('plex.tv down');
        }
        return {
          MediaContainer: { User: [plexUser('610', 'p@x.dev', 'P')] },
        };
      }
    );
    const agent = await loginManager();

    const res = await agent.get('/settings/plex/users');

    assert.strictEqual(res.status, 200);
    assert.deepEqual(
      res.body.map((u: { id: string }) => u.id),
      ['610']
    );
  });
});
