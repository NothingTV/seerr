import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { selectPlexUrls } from './plexServerUrls';

describe('selectPlexUrls', () => {
  const media = {
    mediaUrl: 'P',
    mediaUrl4k: 'P4',
    iOSPlexUrl: 'iP',
    plexServerUrls: { 1: { mediaUrl: 'S', iOSPlexUrl: 'iS' } },
  };

  it('returns the primary urls for the primary server', () => {
    assert.deepEqual(selectPlexUrls(media, 0).mediaUrl, 'P');
  });

  it('returns the primary urls when the server id is unknown', () => {
    assert.deepEqual(selectPlexUrls(media, undefined).mediaUrl4k, 'P4');
  });

  it('returns the urls of an additional server', () => {
    assert.deepEqual(selectPlexUrls(media, 1), {
      mediaUrl: 'S',
      iOSPlexUrl: 'iS',
    });
  });

  it('returns nothing for a server without urls', () => {
    assert.deepEqual(selectPlexUrls(media, 2), {});
  });

  it('returns nothing when the user has no home server', () => {
    assert.deepEqual(selectPlexUrls(media, null), {});
  });

  it('returns nothing when media has no additional server urls', () => {
    assert.deepEqual(selectPlexUrls({ mediaUrl: 'P' }, 1), {});
  });
});
