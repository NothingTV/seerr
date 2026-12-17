import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  getAdditionalPlexServer,
  getAllPlexServers,
  nextPlexServerId,
} from '@server/lib/plexServers';
import type { AdditionalPlexServer } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';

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
