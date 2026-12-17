import animeList from '@server/api/animelist';
import type {
  PlexLibrary,
  PlexLibraryItem,
  PlexMetadata,
} from '@server/api/plexapi';
import PlexAPI from '@server/api/plexapi';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbTvDetails,
  TmdbTvSeasonResult,
} from '@server/api/themoviedb/interfaces';
import { MediaStatus, MediaType } from '@server/constants/media';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import Season from '@server/entity/Season';
import { User } from '@server/entity/User';
import { plexFullScanner } from '@server/lib/scanners/plex';
import { PlexKeyScanner } from '@server/lib/scanners/plex/keyScanner';
import { plexScanRunner } from '@server/lib/scanners/plex/runner';
import type {
  AdditionalPlexServer,
  Library,
  RadarrSettings,
} from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import { runWithMockTimers } from '@server/test/runWithMockTimers';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

Object.defineProperty(animeList, 'sync', {
  value: async () => {},
  configurable: true,
  writable: true,
});

const PRIMARY_URL = 'http://primary:32400';
const serverUrl = (id: number) => `http://extra-${id}:32400`;

interface FakePlexServer {
  libraries: PlexLibrary[];
  contents: Record<string, PlexLibraryItem[]>;
  metadata: Record<string, PlexMetadata>;
  children: Record<string, PlexMetadata[]>;
  failContents?: boolean;
  onContents?: () => void;
}

let fakeServers: Record<string, FakePlexServer> = {};
let plexCalls: string[] = [];
let plexTimeouts: Record<string, number | undefined> = {};

function fakeServerOf(api: unknown): FakePlexServer {
  const baseUrl = (api as { baseUrl: string }).baseUrl;
  plexCalls.push(baseUrl);
  const server = fakeServers[baseUrl];
  if (!server) {
    throw new Error(`No fake Plex server at ${baseUrl}`);
  }
  return server;
}

function plexNotFoundError(): Error {
  return Object.assign(new Error('Request failed with status code 404'), {
    response: { status: 404 },
  });
}

let getTvShowImpl: (args: { tvId: number }) => Promise<TmdbTvDetails> = async ({
  tvId,
}) => fakeTmdbShow(tvId);

for (const method of ['getTvShow', 'getTvShowForScan'] as const) {
  Object.defineProperty(TheMovieDb.prototype, method, {
    get() {
      return async (args: { tvId: number }) => getTvShowImpl(args);
    },
    set() {},
    configurable: true,
  });
}

setupTestDb();

function tmdbSeasons(count: number): TmdbTvSeasonResult[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    air_date: '2024-01-01',
    episode_count: 10,
    name: `Season ${i + 1}`,
    overview: '',
    season_number: i + 1,
  }));
}

function fakeTmdbShow(tmdbId: number): TmdbTvDetails {
  const seasons = tmdbSeasons(1);
  return {
    id: tmdbId,
    content_ratings: { results: [] },
    created_by: [],
    episode_run_time: [],
    first_air_date: '2024-01-01',
    genres: [],
    homepage: '',
    in_production: false,
    languages: ['en'],
    last_air_date: '2024-01-01',
    name: 'Test Show',
    networks: [],
    number_of_episodes: 10,
    number_of_seasons: seasons.length,
    origin_country: ['US'],
    original_language: 'en',
    original_name: 'Test Show',
    overview: '',
    popularity: 0,
    production_companies: [],
    production_countries: [],
    spoken_languages: [],
    seasons,
    status: 'Ended',
    type: 'Scripted',
    vote_average: 0,
    vote_count: 0,
    aggregate_credits: { cast: [] },
    credits: { crew: [] },
    external_ids: {},
    keywords: { results: [] },
    videos: { results: [] },
  };
}

function fakeMedia(videoResolution: string) {
  return {
    id: 1,
    duration: 2400,
    bitrate: 4000,
    width: videoResolution === '4k' ? 3840 : 1920,
    height: videoResolution === '4k' ? 2160 : 1080,
    aspectRatio: 1.78,
    audioChannels: 2,
    audioCodec: 'aac',
    videoCodec: 'h264',
    videoResolution,
    container: 'mkv',
    videoFrameRate: '24p',
    videoProfile: 'high',
  };
}

function fakeMovie(
  ratingKey: string,
  tmdbId: number,
  videoResolution = '1080'
): PlexLibraryItem {
  return {
    ratingKey,
    title: `Movie ${tmdbId}`,
    guid: `tmdb://${tmdbId}`,
    type: 'movie',
    addedAt: 1,
    updatedAt: 1,
    Media: [fakeMedia(videoResolution)],
  };
}

function fakeShow(ratingKey: string, tmdbId: number): PlexLibraryItem {
  return {
    ratingKey,
    title: `Show ${tmdbId}`,
    guid: `tmdb://${tmdbId}`,
    type: 'show',
    addedAt: 1,
    updatedAt: 1,
    Media: [],
  };
}

function fakeShowMetadata(ratingKey: string, tmdbId: number): PlexMetadata {
  return {
    ratingKey,
    guid: `tmdb://${tmdbId}`,
    type: 'show',
    title: `Show ${tmdbId}`,
    Guid: [{ id: `tmdb://${tmdbId}` }],
    Children: {
      size: 12,
      Metadata: [
        {
          ratingKey: `${ratingKey}-s1`,
          guid: `plex://season/${ratingKey}-s1`,
          type: 'season',
          title: 'Season 1',
          Guid: [],
          index: 1,
          leafCount: 0,
          viewedLeafCount: 0,
          addedAt: 1,
          updatedAt: 1,
          Media: [],
        },
      ],
    },
    index: 1,
    leafCount: 0,
    viewedLeafCount: 0,
    addedAt: 1,
    updatedAt: 1,
    Media: [],
  };
}

function fakeEpisodes(prefix: string, count: number): PlexMetadata[] {
  return Array.from({ length: count }, (_, i) => ({
    ratingKey: `${prefix}-ep-${i}`,
    guid: `plex://episode/${prefix}-ep-${i}`,
    type: 'movie' as const,
    title: `Episode ${i + 1}`,
    Guid: [],
    index: i + 1,
    leafCount: 0,
    viewedLeafCount: 0,
    addedAt: 1,
    updatedAt: 1,
    Media: [fakeMedia('1080')],
  }));
}

const movieLibrary: Library = {
  id: 'movies',
  name: 'Movies',
  enabled: true,
  type: 'movie',
};
const showLibrary: Library = {
  id: 'shows',
  name: 'Shows',
  enabled: true,
  type: 'show',
};

function fakePlexServer(
  contents: Record<string, PlexLibraryItem[]> = {}
): FakePlexServer {
  return {
    libraries: [
      {
        key: 'movies',
        title: 'Movies',
        type: 'movie',
        agent: 'tv.plex.agents.movie',
      },
      {
        key: 'shows',
        title: 'Shows',
        type: 'show',
        agent: 'tv.plex.agents.series',
      },
    ],
    contents,
    metadata: {},
    children: {},
  };
}

function additionalServer(id: number): AdditionalPlexServer {
  return {
    id,
    name: `Server ${id}`,
    machineId: `machine-${id}`,
    ip: `extra-${id}`,
    port: 32400,
    libraries: [{ ...movieLibrary }, { ...showLibrary }],
    ownerUserId: 2,
  };
}

function enableRadarr4k(): void {
  getSettings().radarr = [
    {
      id: 0,
      name: 'Radarr 4K',
      hostname: 'localhost',
      port: 7878,
      apiKey: 'test-key',
      baseUrl: '',
      useSsl: false,
      activeProfileId: 1,
      activeProfileName: 'Default',
      activeDirectory: '/movies',
      minimumAvailability: 'released',
      tags: [],
      is4k: true,
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
      overrideRule: [],
      externalUrl: '',
    } satisfies RadarrSettings,
  ];
}

function keyScanner(serverId: number, isRecentOnly = false): PlexKeyScanner {
  const scanner = new PlexKeyScanner(serverId, isRecentOnly);
  for (const method of ['getTvShow', 'getTvShowForScan'] as const) {
    Object.defineProperty(scanner.tmdb, method, {
      value: async (args: { tvId: number }) => getTvShowImpl(args),
      configurable: true,
    });
  }
  return scanner;
}

function runKeyScan(serverId: number, isRecentOnly = false): Promise<void> {
  const scanner = keyScanner(serverId, isRecentOnly);
  return runWithMockTimers(() => scanner.run());
}

async function findMedia(tmdbId: number, mediaType: MediaType) {
  return getRepository(Media).findOne({
    where: { tmdbId, mediaType },
    relations: { seasons: true },
  });
}

describe('PlexKeyScanner', () => {
  beforeEach(async () => {
    const settings = getSettings();
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.radarr = [];
    settings.sonarr = [];
    settings.plex = {
      ...settings.plex,
      ip: 'primary',
      port: 32400,
      libraries: [{ ...movieLibrary }, { ...showLibrary }],
    };
    settings.plexServers = [additionalServer(1)];

    fakeServers = {};
    plexCalls = [];
    plexTimeouts = {};
    getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId);

    mock.method(
      PlexAPI.prototype,
      'getLibraries',
      async function (this: unknown) {
        const api = this as {
          baseUrl: string;
          axios: { defaults: { timeout?: number } };
        };
        plexTimeouts[api.baseUrl] = api.axios.defaults.timeout;
        return fakeServerOf(this).libraries;
      }
    );
    mock.method(
      PlexAPI.prototype,
      'getLibraryContents',
      async function (this: unknown, id: string) {
        const server = fakeServerOf(this);
        server.onContents?.();
        if (server.failContents) {
          throw new Error('Plex server unreachable');
        }
        const items = server.contents[id] ?? [];
        return { totalSize: items.length, items };
      }
    );
    mock.method(
      PlexAPI.prototype,
      'getRecentlyAdded',
      async function (this: unknown, id: string) {
        return fakeServerOf(this).contents[id] ?? [];
      }
    );
    mock.method(
      PlexAPI.prototype,
      'getMetadata',
      async function (this: unknown, key: string) {
        const metadata = fakeServerOf(this).metadata[key];
        if (!metadata) {
          throw plexNotFoundError();
        }
        return metadata;
      }
    );
    mock.method(
      PlexAPI.prototype,
      'getChildrenMetadata',
      async function (this: unknown, key: string) {
        return fakeServerOf(this).children[key] ?? [];
      }
    );
  });

  afterEach(() => {
    mock.restoreAll();
    getSettings().plexServers = [];
    getSettings().radarr = [];
  });

  it('records the server key on a movie row from the primary scan and leaves the rest alone', async () => {
    fakeServers[PRIMARY_URL] = fakePlexServer({
      movies: [fakeMovie('10', 501)],
    });
    fakeServers[serverUrl(1)] = fakePlexServer({
      movies: [fakeMovie('77', 501)],
    });

    await runWithMockTimers(() => plexFullScanner.run());
    const before = await findMedia(501, MediaType.MOVIE);
    assert.ok(before);
    assert.strictEqual(before.ratingKey, '10');
    assert.strictEqual(before.status, MediaStatus.AVAILABLE);

    await runKeyScan(1);

    const after = await findMedia(501, MediaType.MOVIE);
    assert.ok(after);
    assert.deepStrictEqual(after.plexServerKeys, { 1: { ratingKey: '77' } });
    assert.strictEqual(after.ratingKey, before.ratingKey);
    assert.strictEqual(after.ratingKey4k, before.ratingKey4k);
    assert.deepStrictEqual(after.plexRatingKeys, before.plexRatingKeys);
    assert.strictEqual(after.status, before.status);
    assert.strictEqual(after.status4k, before.status4k);
  });

  it('gives the key scan a request timeout and leaves the primary scan without one', async () => {
    fakeServers[PRIMARY_URL] = fakePlexServer();
    fakeServers[serverUrl(1)] = fakePlexServer();

    await runWithMockTimers(() => plexFullScanner.run());
    await runKeyScan(1);

    assert.ok(PRIMARY_URL in plexTimeouts);
    // axios: 0 means no timeout
    assert.ok(!plexTimeouts[PRIMARY_URL]);
    assert.strictEqual(plexTimeouts[serverUrl(1)], 60000);
  });

  it('does not create a media row for a movie the primary server does not have', async () => {
    fakeServers[serverUrl(1)] = fakePlexServer({
      movies: [fakeMovie('78', 502)],
    });

    await runKeyScan(1);

    assert.strictEqual(await findMedia(502, MediaType.MOVIE), null);
    assert.strictEqual(await getRepository(Media).count(), 0);
  });

  it('records ratingKey4k, not ratingKey, for a 4K movie when a 4K Radarr is enabled', async () => {
    enableRadarr4k();
    await getRepository(Media).save(
      new Media({
        tmdbId: 503,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.AVAILABLE,
        ratingKey4k: '11',
      })
    );
    fakeServers[serverUrl(1)] = fakePlexServer({
      movies: [fakeMovie('79', 503, '4k')],
    });

    await runKeyScan(1);

    const media = await findMedia(503, MediaType.MOVIE);
    assert.ok(media);
    assert.deepStrictEqual(media.plexServerKeys, { 1: { ratingKey4k: '79' } });
    assert.strictEqual(media.ratingKey4k, '11');
    assert.strictEqual(media.ratingKey ?? null, null);
  });

  it('records ratingKey for a show with standard episodes without touching seasons or status', async () => {
    await getRepository(Media).save(
      new Media({
        tmdbId: 601,
        mediaType: MediaType.TV,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        ratingKey: '20',
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.PARTIALLY_AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );
    const server = fakePlexServer({ shows: [fakeShow('90', 601)] });
    server.metadata['90'] = fakeShowMetadata('90', 601);
    server.children['90-s1'] = fakeEpisodes('90-s1', 10);
    fakeServers[serverUrl(1)] = server;

    await runKeyScan(1);

    const media = await findMedia(601, MediaType.TV);
    assert.ok(media);
    assert.deepStrictEqual(media.plexServerKeys, { 1: { ratingKey: '90' } });
    assert.strictEqual(media.ratingKey, '20');
    assert.strictEqual(media.status, MediaStatus.PARTIALLY_AVAILABLE);
    assert.strictEqual(media.status4k, MediaStatus.UNKNOWN);
    assert.strictEqual(media.seasons.length, 1);
    assert.strictEqual(media.seasons[0].seasonNumber, 1);
    assert.strictEqual(
      media.seasons[0].status,
      MediaStatus.PARTIALLY_AVAILABLE
    );
    assert.strictEqual(media.seasons[0].status4k, MediaStatus.UNKNOWN);
  });

  describe('cleanup of keys not found', () => {
    async function seedRows() {
      const repository = getRepository(Media);
      await repository.save(
        new Media({
          tmdbId: 701,
          mediaType: MediaType.MOVIE,
          status: MediaStatus.AVAILABLE,
          ratingKey: '30',
        })
      );
      await repository.save(
        new Media({
          tmdbId: 702,
          mediaType: MediaType.MOVIE,
          status: MediaStatus.AVAILABLE,
          ratingKey: '31',
          plexServerKeys: {
            1: { ratingKey: 'old-1' },
            2: { ratingKey: 'b-2' },
          },
        })
      );
      fakeServers[serverUrl(1)] = fakePlexServer({
        movies: [fakeMovie('81', 701)],
      });
    }

    it('removes this server key from rows the full run did not find', async () => {
      await seedRows();

      await runKeyScan(1);

      const a = await findMedia(701, MediaType.MOVIE);
      const b = await findMedia(702, MediaType.MOVIE);
      assert.deepStrictEqual(a?.plexServerKeys, { 1: { ratingKey: '81' } });
      assert.deepStrictEqual(b?.plexServerKeys, { 2: { ratingKey: 'b-2' } });
      assert.strictEqual(b?.ratingKey, '31');
    });

    it('keeps the key of a listed title whose processing fails', async () => {
      await seedRows();
      await getRepository(Media).save(
        new Media({
          tmdbId: 703,
          mediaType: MediaType.MOVIE,
          status: MediaStatus.AVAILABLE,
          ratingKey: '32',
          plexServerKeys: { 1: { ratingKey: '85' } },
        })
      );
      // plex:// guid without Guid metadata: the metadata lookup fails
      fakeServers[serverUrl(1)].contents.movies.push({
        ...fakeMovie('85', 703),
        guid: 'plex://movie/85',
      });

      await runKeyScan(1);

      const kept = await findMedia(703, MediaType.MOVIE);
      const b = await findMedia(702, MediaType.MOVIE);
      assert.deepStrictEqual(kept?.plexServerKeys, { 1: { ratingKey: '85' } });
      assert.deepStrictEqual(b?.plexServerKeys, { 2: { ratingKey: 'b-2' } });
    });

    it('keeps the key of a listed show whose processing fails', async () => {
      await getRepository(Media).save(
        new Media({
          tmdbId: 706,
          mediaType: MediaType.TV,
          status: MediaStatus.AVAILABLE,
          ratingKey: '34',
          plexServerKeys: { 1: { ratingKey: '91' } },
        })
      );
      const server = fakePlexServer({ shows: [fakeShow('91', 706)] });
      server.metadata['91'] = fakeShowMetadata('91', 706);
      fakeServers[serverUrl(1)] = server;
      getTvShowImpl = async () => {
        throw new Error('TMDB timeout');
      };

      await runKeyScan(1);

      const media = await findMedia(706, MediaType.TV);
      assert.deepStrictEqual(media?.plexServerKeys, { 1: { ratingKey: '91' } });
    });

    it('drops an outdated 4K key of a title found again with a standard key', async () => {
      await seedRows();
      await getRepository(Media).update(
        { tmdbId: 701 },
        { plexServerKeys: { 1: { ratingKey: '81', ratingKey4k: 'old-4k' } } }
      );

      await runKeyScan(1);

      const a = await findMedia(701, MediaType.MOVIE);
      assert.deepStrictEqual(a?.plexServerKeys, { 1: { ratingKey: '81' } });
    });

    it('keeps a key another server wrote while the cleanup runs', async () => {
      await seedRows();
      const scanner = keyScanner(1);
      const lock = scanner.asyncLock;
      const dispatch = lock.dispatch;
      lock.dispatch = async (key, callback) => {
        if (key === 702) {
          await getRepository(Media).update(
            { tmdbId: 702 },
            {
              plexServerKeys: {
                1: { ratingKey: 'old-1' },
                2: { ratingKey: 'b-2' },
                3: { ratingKey: 'c-3' },
              },
            }
          );
        }
        return dispatch(key, callback);
      };

      await runWithMockTimers(() => scanner.run());

      const b = await findMedia(702, MediaType.MOVIE);
      assert.deepStrictEqual(b?.plexServerKeys, {
        2: { ratingKey: 'b-2' },
        3: { ratingKey: 'c-3' },
      });
    });

    it('keeps keys of rows not found in a recently added run', async () => {
      await seedRows();

      await runKeyScan(1, true);

      const a = await findMedia(701, MediaType.MOVIE);
      const b = await findMedia(702, MediaType.MOVIE);
      assert.deepStrictEqual(a?.plexServerKeys, { 1: { ratingKey: '81' } });
      assert.deepStrictEqual(b?.plexServerKeys, {
        1: { ratingKey: 'old-1' },
        2: { ratingKey: 'b-2' },
      });
    });

    it('removes no key when the full run fails', async () => {
      await seedRows();
      fakeServers[serverUrl(1)].failContents = true;

      await runKeyScan(1);

      const b = await findMedia(702, MediaType.MOVIE);
      assert.deepStrictEqual(b?.plexServerKeys, {
        1: { ratingKey: 'old-1' },
        2: { ratingKey: 'b-2' },
      });
    });
  });

  it('ends without an error and without calling Plex when the owner has no token', async () => {
    await getRepository(User).update({ id: 2 }, { plexToken: null });
    fakeServers[serverUrl(1)] = fakePlexServer({
      movies: [fakeMovie('82', 704)],
    });

    await runKeyScan(1);

    assert.deepStrictEqual(plexCalls, []);
  });

  it('writes no key for a server removed while its scan runs', async () => {
    await getRepository(Media).save(
      new Media({
        tmdbId: 705,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.AVAILABLE,
        ratingKey: '33',
      })
    );
    const server = fakePlexServer({ movies: [fakeMovie('83', 705)] });
    server.onContents = () => {
      getSettings().plexServers = [];
    };
    fakeServers[serverUrl(1)] = server;

    await runKeyScan(1);

    const media = await findMedia(705, MediaType.MOVIE);
    assert.strictEqual(media?.plexServerKeys ?? null, null);
  });

  it('stores lastScan of a recently added run in the additional server entry', async () => {
    fakeServers[serverUrl(1)] = fakePlexServer();
    const primaryLibraries = JSON.parse(
      JSON.stringify(getSettings().plex.libraries)
    );

    const entryBefore = getSettings().plexServers[0];

    const startedAt = Date.now();
    await runKeyScan(1, true);

    const entry = getSettings().plexServers.find((s) => s.id === 1);
    assert.ok(entry);
    // updated in place, so a route holding the entry does not lose its edits
    assert.strictEqual(entry, entryBefore);
    assert.strictEqual(entry.libraries.length, 2);
    for (const library of entry.libraries) {
      assert.ok(
        (library.lastScan ?? 0) >= startedAt,
        `lastScan of ${library.id} should be set`
      );
    }
    assert.deepStrictEqual(getSettings().plex.libraries, primaryLibraries);
  });
});

describe('plexScanRunner', () => {
  afterEach(() => {
    mock.restoreAll();
    getSettings().plexServers = [];
  });

  it('runs the primary scan, then every key scan even if one fails', async () => {
    getSettings().plexServers = [additionalServer(1), additionalServer(2)];
    const calls: (string | number)[] = [];

    mock.method(plexFullScanner, 'run', async () => {
      calls.push('primary');
    });
    mock.method(
      PlexKeyScanner.prototype,
      'run',
      async function (this: PlexKeyScanner) {
        const serverId = (this as unknown as { serverId: number }).serverId;
        calls.push(serverId);
        if (serverId === 1) {
          throw new Error('Key scan failed');
        }
      }
    );

    await plexScanRunner.run(false);

    assert.deepStrictEqual(calls, ['primary', 1, 2]);
    assert.strictEqual(plexScanRunner.running(false), false);
  });

  /** Lets pending promise callbacks run. */
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  /** Mocks the full primary scan; each call waits until released. */
  function hangingPrimary() {
    const releases: (() => void)[] = [];
    mock.method(plexFullScanner, 'cancel', () => undefined);
    mock.method(plexFullScanner, 'run', async () => {
      await new Promise<void>((resolve) => releases.push(resolve));
    });
    return releases;
  }

  it('releases a hung primary scan on cancel so the next run starts', async () => {
    const releases = hangingPrimary();

    void plexScanRunner.run(false);
    assert.strictEqual(plexScanRunner.running(false), true);

    plexScanRunner.cancel(false);
    assert.strictEqual(plexScanRunner.running(false), false);

    const next = plexScanRunner.run(false);
    assert.strictEqual(releases.length, 2);
    assert.strictEqual(plexScanRunner.running(false), true);
    releases[1]();
    await next;
    assert.strictEqual(plexScanRunner.running(false), false);
    releases[0]();
  });

  it('starts a new primary session when run during a hung primary scan', async () => {
    const releases = hangingPrimary();

    void plexScanRunner.run(false);
    const second = plexScanRunner.run(false);

    assert.strictEqual(releases.length, 2);
    releases[1]();
    await second;
    assert.strictEqual(plexScanRunner.running(false), false);
    releases[0]();
  });

  it('does not start a second run during the key scans', async () => {
    getSettings().plexServers = [additionalServer(1)];
    let primaryRuns = 0;
    let releaseKeyScan: () => void = () => undefined;
    mock.method(plexFullScanner, 'run', async () => {
      primaryRuns++;
    });
    mock.method(PlexKeyScanner.prototype, 'run', async () => {
      await new Promise<void>((resolve) => {
        releaseKeyScan = resolve;
      });
    });

    const first = plexScanRunner.run(false);
    await flush();
    await plexScanRunner.run(false);
    assert.strictEqual(primaryRuns, 1);
    assert.strictEqual(plexScanRunner.running(false), true);

    releaseKeyScan();
    await first;
    assert.strictEqual(plexScanRunner.running(false), false);
  });

  it('lets a superseded run neither clear the newer run nor start key scans', async () => {
    getSettings().plexServers = [additionalServer(1)];
    const releases = hangingPrimary();
    const keyScans: number[] = [];
    mock.method(
      PlexKeyScanner.prototype,
      'run',
      async function (this: PlexKeyScanner) {
        keyScans.push((this as unknown as { serverId: number }).serverId);
      }
    );

    const first = plexScanRunner.run(false);
    const second = plexScanRunner.run(false);

    releases[0]();
    await first;
    assert.deepStrictEqual(keyScans, []);
    assert.strictEqual(plexScanRunner.running(false), true);

    releases[1]();
    await second;
    assert.deepStrictEqual(keyScans, [1]);
    assert.strictEqual(plexScanRunner.running(false), false);
  });
});
