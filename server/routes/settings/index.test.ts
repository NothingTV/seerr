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
    await seedManagerAndAdmin();

    const app = express();
    app.use(express.json());
    app.use(session({ secret: 's', resave: false, saveUninitialized: false }));
    app.use(checkUser);
    app.use('/auth', authRoutes);
    app.use('/settings', isAuthenticated(), settingsRoutes);

    settings.main.localLogin = true;
    const agent = request.agent(app);
    const login = await agent
      .post('/auth/local')
      .send({ email: 'demo@seerr.dev', password: 'test1234' });
    assert.strictEqual(login.status, 200);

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
});
