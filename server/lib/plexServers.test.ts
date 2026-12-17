import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import PlexTvAPI from '@server/api/plextv';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import {
  getAccessiblePlexServerIds,
  getAdditionalPlexServer,
  getAllPlexServers,
  listPlexShareUsers,
  nextPlexServerId,
  pickHomeServer,
} from '@server/lib/plexServers';
import type { AdditionalPlexServer } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { setupTestDb } from '@server/test/db';

const makeServer = (id: number): AdditionalPlexServer => ({
  id,
  name: `Server ${id}`,
  machineId: `machine-${id}`,
  ip: '127.0.0.1',
  port: 32400,
  libraries: [],
  ownerUserId: 10 + id,
});

describe('plexServers', () => {
  beforeEach(() => {
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: '', name: '' };
    settings.plexServers = [];
    settings.plexServerSeq = 0;
  });

  it('returns an empty list without primary machineId and additional servers', () => {
    assert.deepEqual(getAllPlexServers(), []);
  });

  it('lists primary first, then additional servers by id', () => {
    const settings = getSettings();
    settings.plex = {
      ...settings.plex,
      machineId: 'primary',
      name: 'A',
      webAppUrl: 'https://a',
    };
    settings.plexServers = [makeServer(2), makeServer(1)];

    const servers = getAllPlexServers();
    assert.deepEqual(
      servers.map((s) => s.id),
      [0, 1, 2]
    );
    assert.equal(servers[0].ownerUserId, 1);
    assert.equal(servers[0].webAppUrl, 'https://a');
    assert.equal(getAdditionalPlexServer(2)?.machineId, 'machine-2');
    assert.equal(getAdditionalPlexServer(0), undefined);
  });

  it('never reuses ids, even after all servers are removed', () => {
    const settings = getSettings();
    assert.equal(nextPlexServerId(), 1);
    assert.equal(nextPlexServerId(), 2);
    settings.plexServers = [makeServer(1), makeServer(2)];
    settings.plexServers = [];
    assert.equal(nextPlexServerId(), 3);
  });
});

describe('pickHomeServer', () => {
  it('keeps a current server that is still accessible', () => {
    assert.equal(pickHomeServer(1, [0, 1]), 1);
    assert.equal(pickHomeServer(0, [0, 1]), 0);
  });

  it('falls back to the first accessible server', () => {
    assert.equal(pickHomeServer(undefined, [0, 1]), 0);
    assert.equal(pickHomeServer(1, [0]), 0);
    assert.equal(pickHomeServer(0, [1]), 1);
    assert.equal(pickHomeServer(null, [1]), 1);
  });

  it('returns null without accessible servers', () => {
    assert.equal(pickHomeServer(2, []), null);
  });
});

describe('getAccessiblePlexServerIds', () => {
  setupTestDb();

  // tok-admin (primary owner) shares machine P, tok-owner (owner of server 1)
  // shares machine S
  const shares: Record<string, Record<number, string[]>> = {
    'tok-admin': { 500: ['P'], 501: ['P'] },
    'tok-owner': { 500: ['S'], 502: ['S'] },
  };
  let failOwner = false;

  const usersFor = (token: string) => ({
    MediaContainer: {
      User: Object.entries(shares[token]).map(([id, machines]) => ({
        $: { id },
        Server: machines.map((m) => ({ $: { machineIdentifier: m } })),
      })),
    },
  });

  beforeEach(async () => {
    failOwner = false;
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };
    settings.plexServers = [{ ...makeServer(1), machineId: 'S' }];
    settings.plexServerSeq = 1;

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = 'tok-admin';
    await userRepository.save(admin);

    const owner = new User({
      email: 'owner@seerr.dev',
      plexId: 900,
      plexToken: 'tok-owner',
      avatar: '',
    });
    await userRepository.save(owner);
    settings.plexServers[0].ownerUserId = owner.id;

    mock.method(
      PlexTvAPI.prototype,
      'getUsers',
      async function (this: { authToken: string }) {
        if (this.authToken === 'tok-owner' && failOwner) {
          throw new Error('plex.tv down');
        }
        return usersFor(this.authToken);
      }
    );
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it('returns only the server a user is shared on', async () => {
    assert.deepEqual(await getAccessiblePlexServerIds(502), [1]);
    assert.deepEqual(await getAccessiblePlexServerIds(501), [0]);
  });

  it('returns all servers a user is shared on, primary first', async () => {
    assert.deepEqual(await getAccessiblePlexServerIds(500), [0, 1]);
  });

  it('returns an empty list for unknown users', async () => {
    assert.deepEqual(await getAccessiblePlexServerIds(999), []);
  });

  it('treats the owner of a server as having access', async () => {
    failOwner = true;
    assert.ok((await getAccessiblePlexServerIds(900)).includes(1));
  });

  it('keeps primary access when an additional server fails', async () => {
    failOwner = true;
    assert.deepEqual(await getAccessiblePlexServerIds(501), [0]);
    assert.deepEqual(await getAccessiblePlexServerIds(500), [0]);
  });

  it('logs a warning with label Plex Servers when a server check throws', async () => {
    failOwner = true;
    const warn = mock.method(logger, 'warn', () => logger);

    assert.deepEqual(await getAccessiblePlexServerIds(501), [0]);

    const metas = warn.mock.calls
      .map((c) => (c.arguments as unknown[])[1] as { label?: string })
      .filter((meta) => meta?.label === 'Plex Servers');
    assert.equal(metas.length, 1);
    assert.equal((metas[0] as { serverId?: number }).serverId, 1);
  });

  it('does not throw when the owner user does not exist', async () => {
    getSettings().plexServers[0].ownerUserId = 9999;
    assert.deepEqual(await getAccessiblePlexServerIds(500), [0]);
    assert.deepEqual(await getAccessiblePlexServerIds(502), []);
  });
});

describe('listPlexShareUsers', () => {
  setupTestDb();

  let failOwner = false;
  let calls: string[] = [];

  const plexUser = (id: string, email: string, machines: string[]) => ({
    $: { id, title: `T${id}`, username: `u${id}`, email, thumb: `th${id}` },
    Server: machines.map((m) => ({ $: { machineIdentifier: m } })),
  });

  const shares: Record<string, ReturnType<typeof plexUser>[]> = {
    'tok-admin': [
      plexUser('500', 'a@x.dev', ['P']),
      plexUser('501', 'b@x.dev', ['P']),
      plexUser('503', '', ['P']),
      plexUser('504', 'd@x.dev', ['other']),
    ],
    'tok-owner': [
      plexUser('500', 'a@x.dev', ['S']),
      plexUser('502', 'c@x.dev', ['S']),
    ],
  };

  beforeEach(async () => {
    failOwner = false;
    calls = [];
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: 'P', name: 'Primary' };
    settings.plexServers = [{ ...makeServer(1), machineId: 'S' }];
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
        calls.push(this.authToken);
        if (this.authToken === 'tok-owner' && failOwner) {
          throw new Error('plex.tv down');
        }
        return { MediaContainer: { User: shares[this.authToken] } };
      }
    );
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it('lists a user shared by both owners once with both server ids', async () => {
    const users = await listPlexShareUsers();
    assert.deepEqual(
      users.map((u) => [u.id, u.plexServerIds]),
      [
        ['500', [0, 1]],
        ['501', [0]],
        ['502', [1]],
      ]
    );
    assert.equal(users[0].email, 'a@x.dev');
    assert.equal(users[0].thumb, 'th500');
    assert.deepEqual(calls.sort(), ['tok-admin', 'tok-owner']);
  });

  it('counts the owner of a server as shared on it', async () => {
    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexId = 700;
    await userRepository.save(admin);
    // admin is shared on S only; Plex never lists an owner on their own server
    shares['tok-owner'].push(plexUser('700', 'admin@x.dev', ['S']));
    try {
      const users = await listPlexShareUsers();
      assert.deepEqual(
        users.find((u) => u.id === '700')?.plexServerIds,
        [0, 1]
      );
    } finally {
      shares['tok-owner'].pop();
    }
  });

  it('logs when a server owner is missing', async () => {
    getSettings().plexServers[0].ownerUserId = 9999;
    const warn = mock.method(logger, 'warn', () => logger);

    const users = await listPlexShareUsers();

    assert.deepEqual(
      users.map((u) => u.id),
      ['500', '501']
    );
    const meta = warn.mock.calls
      .map((c) => (c.arguments as unknown[])[1] as { serverId?: number })
      .find((m) => m?.serverId === 1);
    assert.ok(meta);
  });

  it('keeps the other owners when one fails and logs it', async () => {
    failOwner = true;
    const warn = mock.method(logger, 'warn', () => logger);

    const users = await listPlexShareUsers();

    assert.deepEqual(
      users.map((u) => u.id),
      ['500', '501']
    );
    const metas = warn.mock.calls
      .map(
        (c) =>
          (c.arguments as unknown[])[1] as {
            label?: string;
            serverId?: number;
          }
      )
      .filter((meta) => meta?.label === 'Plex Servers');
    assert.equal(metas.length, 1);
    assert.equal(metas[0].serverId, 1);
  });

  it('throws when the only configured server cannot be listed', async () => {
    getSettings().plexServers = [];
    mock.method(PlexTvAPI.prototype, 'getUsers', async () => {
      throw new Error('token expired');
    });
    mock.method(logger, 'warn', () => logger);

    await assert.rejects(listPlexShareUsers(), /token expired/);
  });

  it('throws when no configured server can be listed', async () => {
    failOwner = true;
    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({ where: { id: 1 } });
    admin.plexToken = null;
    await userRepository.save(admin);
    mock.method(logger, 'warn', () => logger);

    await assert.rejects(listPlexShareUsers());
  });

  it('returns an empty list without configured servers', async () => {
    const settings = getSettings();
    settings.plex = { ...settings.plex, machineId: '' };
    settings.plexServers = [];

    assert.deepEqual(await listPlexShareUsers(), []);
  });
});
