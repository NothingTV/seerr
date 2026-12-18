import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import TracearrAPI, { TracearrUnavailableError } from '@server/api/tracearr';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import session from 'express-session';
import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import path from 'path';
import request from 'supertest';
import authRoutes from './auth';
import discoverRoutes from './discover';

let app: Express;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/discover', isAuthenticated(), discoverRoutes);
  // Same request validation as the real app, for the /api/v1 mount only
  app.use(
    OpenApiValidator.middleware({
      apiSpec: path.join(__dirname, '../../seerr-api.yml'),
      validateRequests: true,
      ignorePaths: (p: string) => !p.startsWith('/api/v1'),
    })
  );
  app.use('/api/v1/discover', isAuthenticated(), discoverRoutes);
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

before(() => {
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

describe('GET /discover/tracearr/popular', () => {
  const top = (
    mediaType: 'movie' | 'show',
    tmdbId: number,
    uniqueUsers: number
  ) => ({
    media_type: mediaType,
    tmdb_id: tmdbId,
    plays: 99,
    unique_users: uniqueUsers,
  });

  const movieDetails = (id: number) =>
    ({
      id,
      adult: false,
      genres: [],
      original_language: 'en',
      original_title: `Movie ${id}`,
      overview: '',
      popularity: 1,
      release_date: '2020-01-01',
      title: `Movie ${id}`,
      video: false,
      vote_average: 1,
      vote_count: 1,
    }) as unknown as TmdbMovieDetails;

  const tvDetails = (id: number) =>
    ({
      id,
      genres: [],
      name: `Show ${id}`,
      original_name: `Show ${id}`,
      origin_country: [],
      original_language: 'en',
      overview: '',
      popularity: 1,
      first_air_date: '2020-01-01',
      vote_average: 1,
      vote_count: 1,
    }) as unknown as TmdbTvDetails;

  // getMovie/getTvShow are instance properties, so stub them via the prototype.
  const originalDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const stubTmdb = (name: string, fn: unknown) => {
    originalDescriptors.set(
      name,
      Object.getOwnPropertyDescriptor(TheMovieDb.prototype, name)
    );
    Object.defineProperty(TheMovieDb.prototype, name, {
      get: () => fn,
      set() {},
      configurable: true,
    });
  };

  const mockTmdb = (failMovieId?: number) => {
    stubTmdb('getMovie', async ({ movieId }: { movieId: number }) => {
      if (movieId === failMovieId) {
        throw new Error('tmdb failure');
      }
      return movieDetails(movieId);
    });
    stubTmdb('getTvShow', async ({ tvId }: { tvId: number }) =>
      tvDetails(tvId)
    );
  };

  beforeEach(() => {
    getSettings().tracearr = {
      url: 'http://tracearr.internal.test',
      apiKey: 'test-key',
    };
  });

  afterEach(() => {
    mock.restoreAll();
    for (const [name, descriptor] of originalDescriptors) {
      if (descriptor) {
        Object.defineProperty(TheMovieDb.prototype, name, descriptor);
      } else {
        delete (TheMovieDb.prototype as unknown as Record<string, unknown>)[
          name
        ];
      }
    }
    originalDescriptors.clear();
    getSettings().tracearr = {};
  });

  it('returns mapped results for a signed-in user without admin rights', async () => {
    mock.method(TracearrAPI.prototype, 'getTopMedia', async (type: string) =>
      type === 'movie' ? [top('movie', 11, 5)] : [top('show', 22, 3)]
    );
    mockTmdb();

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get('/discover/tracearr/popular');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.page, 1);
    assert.strictEqual(res.body.totalPages, 1);
    assert.strictEqual(res.body.totalResults, 2);
    assert.strictEqual(res.body.results[0].mediaType, 'movie');
    assert.strictEqual(res.body.results[0].id, 11);
    assert.strictEqual(res.body.results[1].mediaType, 'tv');
    const body = JSON.stringify(res.body);
    assert.ok(!body.includes('"plays"'));
    assert.ok(!body.includes('"unique_users"'));
  });

  it('drops a title whose tmdb lookup fails', async () => {
    mock.method(TracearrAPI.prototype, 'getTopMedia', async (type: string) =>
      type === 'movie' ? [top('movie', 11, 5), top('movie', 12, 4)] : []
    );
    mockTmdb(11);

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get('/discover/tracearr/popular');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results.length, 1);
    assert.strictEqual(res.body.results[0].id, 12);
  });

  it('returns an empty list when tracearr is unavailable', async () => {
    mock.method(TracearrAPI.prototype, 'getTopMedia', async () => {
      throw new TracearrUnavailableError();
    });

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get('/discover/tracearr/popular');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body.results, []);
  });

  it('accepts the page and language query parameters the slider sends', async () => {
    mock.method(TracearrAPI.prototype, 'getTopMedia', async (type: string) =>
      type === 'movie' ? [top('movie', 11, 5)] : []
    );
    mockTmdb();

    const agent = await loginAs('demo@seerr.dev', 'test1234');
    const res = await agent.get(
      '/api/v1/discover/tracearr/popular?page=1&language=en'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results.length, 1);
    assert.strictEqual(res.body.results[0].id, 11);
  });

  it('rejects anonymous requests', async () => {
    const res = await request(app).get('/discover/tracearr/popular');

    assert.strictEqual(res.status, 403);
  });
});
