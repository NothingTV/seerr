import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveDeepLinks, selectPlexUrls } from './plexServerUrls';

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

describe('resolveDeepLinks', () => {
  const media = {
    mediaUrl: 'P',
    mediaUrl4k: 'P4',
    iOSPlexUrl: 'iP',
    iOSPlexUrl4k: 'iP4',
    plexServerUrls: {
      1: { mediaUrl: 'S', iOSPlexUrl: 'iS' },
      2: { mediaUrl: 'T', mediaUrl4k: 'T4' },
    },
  };
  const base = {
    media,
    isPlex: true,
    userLoaded: true,
    plexServerId: 0 as number | null | undefined,
    isIOS: false,
  };

  it('leaves the raw fields untouched for non-Plex servers', () => {
    assert.deepEqual(
      resolveDeepLinks({
        ...base,
        isPlex: false,
        userLoaded: false,
        isIOS: true,
      }),
      { mediaUrl: 'P', mediaUrl4k: 'P4' }
    );
  });

  it('returns no urls while the user is not loaded', () => {
    assert.deepEqual(
      resolveDeepLinks({ ...base, userLoaded: false, plexServerId: undefined }),
      {}
    );
  });

  it('treats a missing plexServerId of a loaded user as primary', () => {
    assert.deepEqual(resolveDeepLinks({ ...base, plexServerId: undefined }), {
      mediaUrl: 'P',
      mediaUrl4k: 'P4',
    });
  });

  it('returns no urls without a home server', () => {
    const result = resolveDeepLinks({ ...base, plexServerId: null });
    assert.equal(result.mediaUrl, undefined);
    assert.equal(result.mediaUrl4k, undefined);
  });

  it('uses only the home server urls, never the primary ones', () => {
    const result = resolveDeepLinks({ ...base, plexServerId: 1 });
    assert.deepEqual(result, { mediaUrl: 'S', mediaUrl4k: undefined });
  });

  it('returns the iOS variants of the selected server', () => {
    assert.deepEqual(resolveDeepLinks({ ...base, isIOS: true }), {
      mediaUrl: 'iP',
      mediaUrl4k: 'iP4',
    });
    assert.deepEqual(
      resolveDeepLinks({ ...base, plexServerId: 1, isIOS: true }),
      {
        mediaUrl: 'iS',
        mediaUrl4k: undefined,
      }
    );
  });

  it('leaves mediaUrl4k undefined when the server entry has none', () => {
    assert.equal(
      resolveDeepLinks({ ...base, plexServerId: 1 }).mediaUrl4k,
      undefined
    );
  });
});
