import type {
  TracearrAccount,
  TracearrHistoryRecord,
  TracearrIdentity,
  TracearrMediaStats,
} from '@server/api/tracearr';
import TracearrAPI, { TracearrUnavailableError } from '@server/api/tracearr';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import {
  findIdentity,
  getMediaWatchData,
  getPopularTitles,
  getUserWatchData,
  isTracearrConfigured,
  matchRule,
  usersOfIdentities,
} from '@server/lib/tracearr';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

const account = (
  externalUserId: string,
  overrides: Partial<TracearrAccount> = {}
): TracearrAccount => ({
  server_type: 'plex',
  external_user_id: externalUserId,
  username: 'someone-else',
  removed_at: null,
  ...overrides,
});

const identity = (
  id: string,
  overrides: Partial<TracearrIdentity> = {}
): TracearrIdentity => ({
  id,
  username: `name-${id}`,
  email: null,
  plex_account_id: null,
  accounts: [],
  ...overrides,
});

const user = (overrides: Record<string, unknown> = {}) => ({
  plexId: 5001 as number | null,
  plexUsername: 'owner-a' as string | null,
  email: 'owner-a@example.test',
  ...overrides,
});

describe('tracearr identity matching', () => {
  it('rule 1: matches plex_account_id', () => {
    assert.equal(
      matchRule(user(), identity('a', { plex_account_id: '5001' })),
      1
    );
  });

  it('rule 2: matches a live plex account by external id', () => {
    assert.equal(
      matchRule(user(), identity('a', { accounts: [account('5001')] })),
      2
    );
  });

  it('rule 3: matches a removed plex account by external id', () => {
    assert.equal(
      matchRule(
        user(),
        identity('a', {
          accounts: [account('5001', { removed_at: '2025-01-01T00:00:00Z' })],
        })
      ),
      3
    );
  });

  it('rule 4: matches the owner account by username or email', () => {
    const owner = identity('a', {
      accounts: [account('1', { username: 'Owner-A' })],
    });
    assert.equal(matchRule(user({ plexId: null }), owner), 4);
    const byEmail = identity('b', {
      email: 'OWNER-A@example.test',
      accounts: [account('1')],
    });
    assert.equal(matchRule(user({ plexUsername: null }), byEmail), 4);
  });

  it('ignores external id 1 in rules 2 and 3', () => {
    const i = identity('a', {
      accounts: [account('1'), account('1', { removed_at: '2025-01-01' })],
    });
    assert.equal(matchRule(user({ plexId: 1 }), i), 0);
  });

  it('ignores non-plex accounts', () => {
    const i = identity('a', {
      accounts: [account('5001', { server_type: 'jellyfin' })],
    });
    assert.equal(matchRule(user(), i), 0);
  });

  it('does not match empty usernames or e-mails in rule 4', () => {
    const i = identity('a', { accounts: [account('1', { username: '' })] });
    assert.equal(
      matchRule(user({ plexId: null, plexUsername: '', email: '' }), i),
      0
    );
  });

  it('prefers the earlier rule', () => {
    const b = identity('b', {
      accounts: [account('1', { username: 'owner-a' })],
    });
    const a = identity('a', { accounts: [account('5001')] });
    assert.equal(findIdentity(user(), [b, a]), a);
  });

  it('keeps list order on a tie', () => {
    const first = identity('a', { accounts: [account('5001')] });
    const second = identity('b', { accounts: [account('5001')] });
    assert.equal(findIdentity(user(), [first, second]), first);
  });

  it('returns null when nothing matches', () => {
    assert.equal(findIdentity(user(), [identity('a')]), null);
  });

  it('lists a user when any matching identity watched, not only the best', () => {
    const best = identity('best', { plex_account_id: '5001' });
    const other = identity('other', { accounts: [account('5001')] });
    const u = user();
    assert.deepEqual(usersOfIdentities([u], [best, other], ['other']), [u]);
    assert.deepEqual(usersOfIdentities([u], [best, other], ['nobody']), []);
  });

  it('maps several users to one identity', () => {
    const i = identity('a', { accounts: [account('5001'), account('5002')] });
    const other = identity('b', { accounts: [account('5003')] });
    const u1 = user();
    const u2 = user({ plexId: 5002 });
    const u3 = user({ plexId: 5003 });
    assert.deepEqual(usersOfIdentities([u1, u2, u3], [i, other], ['a']), [
      u1,
      u2,
    ]);
  });
});

describe('isTracearrConfigured', () => {
  const settings = getSettings();
  afterEach(() => {
    settings.tracearr = {};
  });

  it('needs both url and apiKey', () => {
    settings.tracearr = {};
    assert.equal(isTracearrConfigured(), false);
    settings.tracearr = { url: 'http://tracearr.example.test' };
    assert.equal(isTracearrConfigured(), false);
    settings.tracearr = { apiKey: 'key' };
    assert.equal(isTracearrConfigured(), false);
    settings.tracearr = { url: 'http://tracearr.example.test', apiKey: 'key' };
    assert.equal(isTracearrConfigured(), true);
  });
});

describe('getMediaWatchData', () => {
  setupTestDb();

  const stats = (all: number, last30: number, last7: number) =>
    ({
      media_id: 'media-1',
      windows: {
        all_time: { combined: { plays: all } },
        last_30: { combined: { plays: last30 } },
        last_7: { combined: { plays: last7 } },
      },
    }) as TracearrMediaStats;

  const configure = (externalUrl = 'https://tracearr.example.test///') => {
    const settings = getSettings();
    settings.tracearr = {
      url: 'http://tracearr.internal.test',
      apiKey: 'test-key',
      externalUrl,
    };
  };

  const saveMedia = (mediaType: MediaType, tvdbId?: number) =>
    getRepository(Media).save(
      new Media({
        mediaType,
        tmdbId: 10,
        tvdbId,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );

  afterEach(() => {
    mock.restoreAll();
    getSettings().tracearr = {};
  });

  it('builds the title payload', async () => {
    configure();
    const userRepository = getRepository(User);
    await userRepository.save(
      new User({
        email: 'viewer@example.test',
        plexId: 7001,
        plexUsername: 'v',
        avatar: '',
      })
    );
    const media = await saveMedia(MediaType.MOVIE);
    const refs: string[] = [];
    mock.method(TracearrAPI.prototype, 'getMediaStats', async (ref: string) => {
      refs.push(ref);
      return stats(15, 15, 1);
    });
    mock.method(TracearrAPI.prototype, 'getMediaWatchers', async () => [
      { user: { user_id: 'identity-a' }, plays: 3 },
      { user: { user_id: 'identity-b' }, plays: 1 },
    ]);
    mock.method(TracearrAPI.prototype, 'getUsers', async () => [
      identity('identity-a', { plex_account_id: '7001' }),
      identity('identity-b', { plex_account_id: '9999' }),
    ]);

    const result = await getMediaWatchData(media);

    assert.deepEqual(refs, ['movie:tmdb:10']);
    assert.equal(result.data?.playCount, 15);
    assert.equal(result.data?.playCount30Days, 15);
    assert.equal(result.data?.playCount7Days, 1);
    assert.equal(result.data?.users.length, 1);
    assert.equal(result.data?.users[0].plexId, 7001);
    assert.equal(
      result.tracearrUrl,
      'https://tracearr.example.test/media/media-1'
    );
    assert.equal(result.data4k, undefined);
  });

  it('falls back to the tvdb ref for a show', async () => {
    configure();
    const media = await saveMedia(MediaType.TV, 20);
    mock.method(TracearrAPI.prototype, 'getMediaStats', async (ref: string) =>
      ref === 'show:tvdb:20' ? stats(2, 1, 0) : null
    );
    const watchers = mock.method(
      TracearrAPI.prototype,
      'getMediaWatchers',
      async () => []
    );
    mock.method(TracearrAPI.prototype, 'getUsers', async () => []);

    const result = await getMediaWatchData(media);

    assert.equal(result.data?.playCount, 2);
    assert.equal(watchers.mock.calls[0].arguments[0], 'show:tvdb:20');
  });

  it('returns an empty object for an unknown title', async () => {
    configure();
    const media = await saveMedia(MediaType.TV);
    mock.method(TracearrAPI.prototype, 'getMediaStats', async () => null);

    assert.deepEqual(await getMediaWatchData(media), {});
  });

  it('uses url when externalUrl is empty', async () => {
    configure('');
    const media = await saveMedia(MediaType.MOVIE);
    mock.method(TracearrAPI.prototype, 'getMediaStats', async () =>
      stats(1, 1, 1)
    );
    mock.method(TracearrAPI.prototype, 'getMediaWatchers', async () => []);
    mock.method(TracearrAPI.prototype, 'getUsers', async () => []);

    const result = await getMediaWatchData(media);

    assert.equal(
      result.tracearrUrl,
      'http://tracearr.internal.test/media/media-1'
    );
  });

  it('strips the api path from the link base', async () => {
    getSettings().tracearr = {
      url: 'https://tracearr.example.test/api/v2/public/',
      apiKey: 'test-key',
    };
    const media = await saveMedia(MediaType.MOVIE);
    mock.method(TracearrAPI.prototype, 'getMediaStats', async () =>
      stats(1, 1, 1)
    );
    mock.method(TracearrAPI.prototype, 'getMediaWatchers', async () => []);
    mock.method(TracearrAPI.prototype, 'getUsers', async () => []);

    const result = await getMediaWatchData(media);

    assert.equal(
      result.tracearrUrl,
      'https://tracearr.example.test/media/media-1'
    );
  });
});

describe('getUserWatchData', () => {
  setupTestDb();

  const owner = {
    plexId: 7001,
    plexUsername: 'owner-a',
    email: 'owner-a@example.test',
  };

  const configure = () => {
    getSettings().tracearr = {
      url: 'http://tracearr.internal.test',
      apiKey: 'test-key',
    };
  };

  const saveMedia = (mediaType: MediaType, tmdbId: number) =>
    getRepository(Media).save(
      new Media({
        mediaType,
        tmdbId,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );

  const movie = (tmdbId: number | null): TracearrHistoryRecord => ({
    media_type: 'movie',
    media_id: `m-${tmdbId}`,
    show_media_id: null,
    tmdb_id: tmdbId,
    started_at: '2026-01-01T00:00:00Z',
  });

  const episode = (showMediaId: string | null): TracearrHistoryRecord => ({
    media_type: 'episode',
    media_id: 'episode-x',
    show_media_id: showMediaId,
    tmdb_id: 999999,
    started_at: '2026-01-01T00:00:00Z',
  });

  const mockClient = (
    history: TracearrHistoryRecord[],
    shows: Record<string, number | null> = {}
  ) => {
    mock.method(TracearrAPI.prototype, 'getUsers', async () => [
      identity('identity-a', { plex_account_id: '7001' }),
    ]);
    mock.method(TracearrAPI.prototype, 'getUserStats', async () => ({
      windows: { all_time: { plays: 42, watch_time_ms: 0 } },
    }));
    mock.method(TracearrAPI.prototype, 'getUserHistory', async () => history);
    return mock.method(
      TracearrAPI.prototype,
      'getMedia',
      async (ref: string) =>
        ref in shows && shows[ref] !== null
          ? { id: ref, media_type: 'show', tmdb_id: shows[ref], tvdb_id: null }
          : ref in shows
            ? { id: ref, media_type: 'show', tmdb_id: null, tvdb_id: null }
            : null
    );
  };

  afterEach(() => {
    mock.restoreAll();
    getSettings().tracearr = {};
  });

  it('returns zero data without an identity', async () => {
    configure();
    mock.method(TracearrAPI.prototype, 'getUsers', async () => []);

    assert.deepEqual(await getUserWatchData(owner), {
      recentlyWatched: [],
      playCount: 0,
    });
  });

  it('lists each title once, newest first', async () => {
    configure();
    const s = await saveMedia(MediaType.TV, 100);
    const m = await saveMedia(MediaType.MOVIE, 200);
    const n = await saveMedia(MediaType.MOVIE, 300);
    const getMedia = mockClient(
      [episode('show-s'), movie(200), episode('show-s'), movie(300)],
      { 'show-s': 100 }
    );

    const result = await getUserWatchData(owner);

    assert.equal(result.playCount, 42);
    assert.deepEqual(
      result.recentlyWatched.map((media) => media.id),
      [s.id, m.id, n.id]
    );
    assert.equal(getMedia.mock.callCount(), 1);
  });

  it('skips titles seerr does not know', async () => {
    configure();
    const s = await saveMedia(MediaType.TV, 100);
    const n = await saveMedia(MediaType.MOVIE, 300);
    mockClient([episode('show-s'), movie(200), movie(300)], {
      'show-s': 100,
    });

    const result = await getUserWatchData(owner);

    assert.deepEqual(
      result.recentlyWatched.map((media) => media.id),
      [s.id, n.id]
    );
  });

  it('does not mix up a movie and a show with the same tmdb id', async () => {
    configure();
    await saveMedia(MediaType.TV, 100);
    mockClient([movie(100)]);

    assert.deepEqual((await getUserWatchData(owner)).recentlyWatched, []);
  });

  it('stops at 20 titles', async () => {
    configure();
    const history: TracearrHistoryRecord[] = [];
    for (let i = 1; i <= 25; i++) {
      await saveMedia(MediaType.MOVIE, i);
      history.push(movie(i));
    }
    mockClient(history);

    const result = await getUserWatchData(owner);

    assert.equal(result.recentlyWatched.length, 20);
    assert.deepEqual(
      result.recentlyWatched.map((media) => media.tmdbId),
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
  });

  it('fills up to 20 with later titles when earlier ones are unknown to seerr', async () => {
    configure();
    const history: TracearrHistoryRecord[] = [];
    for (let i = 1; i <= 25; i++) {
      if (i > 3) {
        await saveMedia(MediaType.MOVIE, i);
      }
      history.push(movie(i));
    }
    mockClient(history);

    const result = await getUserWatchData(owner);

    assert.deepEqual(
      result.recentlyWatched.map((media) => media.tmdbId),
      Array.from({ length: 20 }, (_, i) => i + 4)
    );
  });

  it('skips a show whose lookup fails with a plain error', async () => {
    configure();
    const m = await saveMedia(MediaType.MOVIE, 200);
    const s = await saveMedia(MediaType.TV, 100);
    mockClient([episode('show-bad'), movie(200), episode('show-s')]);
    mock.method(TracearrAPI.prototype, 'getMedia', async (ref: string) => {
      if (ref === 'show-bad') {
        throw new Error('Tracearr request failed with status 403');
      }
      return { id: ref, media_type: 'show', tmdb_id: 100, tvdb_id: null };
    });

    const result = await getUserWatchData(owner);

    assert.deepEqual(
      result.recentlyWatched.map((media) => media.id),
      [m.id, s.id]
    );
  });

  it('rejects when a show lookup reports an outage', async () => {
    configure();
    mockClient([episode('show-a'), episode('show-b')]);
    mock.method(TracearrAPI.prototype, 'getMedia', async (ref: string) => {
      if (ref === 'show-b') {
        throw new TracearrUnavailableError();
      }
      return { id: ref, media_type: 'show', tmdb_id: 100, tvdb_id: null };
    });

    await assert.rejects(getUserWatchData(owner), TracearrUnavailableError);
  });

  it('looks up at most four shows at a time', async () => {
    configure();
    mockClient(
      Array.from({ length: 10 }, (_, i) => episode(`show-${i}`)),
      {}
    );
    let running = 0;
    let peak = 0;
    mock.method(TracearrAPI.prototype, 'getMedia', async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return null;
    });

    await getUserWatchData(owner);

    assert.equal(peak, 4);
  });

  it('skips records without ids', async () => {
    configure();
    const m = await saveMedia(MediaType.MOVIE, 200);
    mockClient(
      [
        movie(null),
        episode(null),
        episode('show-unknown'),
        episode('show-blank'),
        movie(200),
      ],
      { 'show-blank': null }
    );

    const result = await getUserWatchData(owner);

    assert.deepEqual(
      result.recentlyWatched.map((media) => media.id),
      [m.id]
    );
  });
});

describe('getPopularTitles', () => {
  const settings = getSettings();
  const top = (
    mediaType: 'movie' | 'show',
    tmdbId: number | null,
    uniqueUsers: number,
    plays: number
  ) => ({
    media_type: mediaType,
    tmdb_id: tmdbId,
    plays,
    unique_users: uniqueUsers,
  });

  const mockTop = (movies: unknown[], shows: unknown[]) =>
    mock.method(
      TracearrAPI.prototype,
      'getTopMedia',
      async (mediaType: 'movie' | 'show') =>
        mediaType === 'movie' ? movies : shows
    );

  afterEach(() => {
    mock.restoreAll();
    settings.tracearr = {};
  });

  it('merges and ranks movies and shows', async () => {
    settings.tracearr = { url: 'http://tracearr.example.test', apiKey: 'key' };
    mockTop(
      [top('movie', 1, 10, 15), top('movie', 2, 7, 19)],
      [top('show', 3, 7, 54), top('show', 4, 6, 32)]
    );

    assert.deepEqual(await getPopularTitles(), [
      { mediaType: 'movie', tmdbId: 1 },
      { mediaType: 'tv', tmdbId: 3 },
      { mediaType: 'movie', tmdbId: 2 },
      { mediaType: 'tv', tmdbId: 4 },
    ]);
  });

  it('drops entries without a tmdb id', async () => {
    settings.tracearr = { url: 'http://tracearr.example.test', apiKey: 'key' };
    mockTop([top('movie', null, 10, 15), top('movie', 2, 1, 1)], []);

    assert.deepEqual(await getPopularTitles(), [
      { mediaType: 'movie', tmdbId: 2 },
    ]);
  });

  it('keeps 20 titles', async () => {
    settings.tracearr = { url: 'http://tracearr.example.test', apiKey: 'key' };
    mockTop(
      Array.from({ length: 20 }, (_, i) => top('movie', i + 1, 100 - i, 5)),
      Array.from({ length: 20 }, (_, i) => top('show', i + 101, 50 - i, 5))
    );

    assert.equal((await getPopularTitles()).length, 20);
  });

  it('returns nothing when tracearr is not configured', async () => {
    settings.tracearr = {};
    const getTopMedia = mockTop([top('movie', 1, 1, 1)], []);

    assert.deepEqual(await getPopularTitles(), []);
    assert.equal(getTopMedia.mock.callCount(), 0);
  });
});
