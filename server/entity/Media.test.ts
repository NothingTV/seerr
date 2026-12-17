import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';

describe('Media per-server Plex keys', () => {
  setupTestDb();

  let original: {
    type: MediaServerType;
    machineId?: string;
    webAppUrl?: string;
    plexServers: ReturnType<typeof getSettings>['plexServers'];
  };

  beforeEach(() => {
    const settings = getSettings();
    original = {
      type: settings.main.mediaServerType,
      machineId: settings.plex.machineId,
      webAppUrl: settings.plex.webAppUrl,
      plexServers: settings.plexServers,
    };
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.plex.machineId = 'P';
    settings.plex.webAppUrl = undefined;
    settings.plexServers = [
      {
        id: 1,
        name: 'B',
        machineId: 'S',
        ip: 'plex-b',
        port: 32400,
        webAppUrl: 'https://plex.b.example',
        libraries: [],
        ownerUserId: 1,
      },
    ];
  });

  afterEach(() => {
    const settings = getSettings();
    settings.main.mediaServerType = original.type;
    settings.plex.machineId = original.machineId ?? '';
    settings.plex.webAppUrl = original.webAppUrl;
    settings.plexServers = original.plexServers;
  });

  it('builds urls for an additional server', () => {
    const m = new Media({
      ratingKey: '10',
      plexServerKeys: { 1: { ratingKey: '77' } },
    });
    m.setPlexUrls();
    assert.equal(
      m.mediaUrl,
      'https://app.plex.tv/desktop#!/server/P/details?key=%2Flibrary%2Fmetadata%2F10'
    );
    assert.equal(
      m.plexServerUrls?.[1].mediaUrl,
      'https://plex.b.example#!/server/S/details?key=%2Flibrary%2Fmetadata%2F77'
    );
    assert.equal(
      m.plexServerUrls?.[1].iOSPlexUrl,
      'plex://preplay/?metadataKey=%2Flibrary%2Fmetadata%2F77&server=S'
    );
    assert.equal(m.plexServerUrls?.[1].mediaUrl4k, undefined);
  });

  it('builds no additional url when the primary ratingKey is gone', () => {
    const m = new Media({
      ratingKey: null,
      plexServerKeys: { 1: { ratingKey: '77' } },
    });
    m.setPlexUrls();
    assert.equal(m.plexServerUrls?.[1]?.mediaUrl, undefined);
  });

  it('ignores keys of servers that no longer exist', () => {
    const m = new Media({
      ratingKey: '10',
      plexServerKeys: { 9: { ratingKey: '1' } },
    });
    m.setPlexUrls();
    assert.equal(m.plexServerUrls?.[9], undefined);
  });

  it('setPlexServerKey reports changes', () => {
    const m = new Media();
    assert.equal(m.setPlexServerKey(1, '77', false), true);
    assert.equal(m.setPlexServerKey(1, '77', false), false);
    assert.equal(m.setPlexServerKey(1, '78', true), true);
    assert.deepEqual(m.plexServerKeys, {
      1: { ratingKey: '77', ratingKey4k: '78' },
    });
  });

  it('removePlexServerKeys nulls an emptied map', () => {
    const m = new Media({ plexServerKeys: { 1: { ratingKey: '77' } } });
    assert.equal(m.removePlexServerKeys(1), true);
    assert.equal(m.plexServerKeys, null);
    assert.equal(m.removePlexServerKeys(1), false);
  });

  it('resetServiceData clears per variant', () => {
    const m = new Media({
      plexServerKeys: { 1: { ratingKey: '77', ratingKey4k: '78' } },
    });
    m.resetServiceData(false);
    assert.deepEqual(m.plexServerKeys, { 1: { ratingKey4k: '78' } });
    m.resetServiceData();
    assert.equal(m.plexServerKeys, null);
  });

  it('round-trips plexServerKeys through the database', async () => {
    const repo = getRepository(Media);
    const saved = await repo.save(
      new Media({
        tmdbId: 4242,
        mediaType: 'movie' as never,
        plexServerKeys: { 1: { ratingKey: '77', ratingKey4k: '78' } },
      })
    );
    const loaded = await repo.findOneByOrFail({ id: saved.id });
    assert.deepEqual(loaded.plexServerKeys, {
      1: { ratingKey: '77', ratingKey4k: '78' },
    });
  });
});
