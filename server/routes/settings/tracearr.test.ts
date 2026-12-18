import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import TracearrAPI from '@server/api/tracearr';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import { setupTestDb } from '@server/test/db';
import axios from 'axios';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import settingsRoutes from '.';

let app: Express;

before(() => {
  app = express();
  app.use(express.json());
  app.use(session({ secret: 's', resave: false, saveUninitialized: false }));
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/settings', isAuthenticated(Permission.ADMIN), settingsRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
});

setupTestDb();

async function loginAs(email: string) {
  getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

const body = {
  url: 'http://tracearr.test',
  apiKey: 'trr_pub_test',
  externalUrl: 'http://tracearr-public.test',
};

let getServers: ReturnType<typeof mock.method>;

beforeEach(() => {
  getSettings().tracearr = {};
  getServers = mock.method(TracearrAPI.prototype, 'getServers', async () => []);
});

afterEach(() => {
  mock.restoreAll();
  getSettings().tracearr = {};
});

describe('settings/tracearr', () => {
  it('saves when tracearr answers', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/tracearr').send(body);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(getSettings().tracearr.url, 'http://tracearr.test');
    assert.strictEqual(getServers.mock.callCount(), 1);
    const get = await agent.get('/settings/tracearr');
    assert.strictEqual(get.status, 200);
    assert.strictEqual(get.body.apiKey, 'trr_pub_test');
  });

  it('keeps the old settings when tracearr is unreachable', async () => {
    getSettings().tracearr = { url: 'http://old.test', apiKey: 'old_key' };
    getServers.mock.mockImplementation(async () => {
      throw new Error('down');
    });

    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/tracearr').send(body);

    assert.strictEqual(res.status, 500);
    assert.strictEqual(res.body.message, 'Unable to connect to Tracearr.');
    assert.strictEqual(getSettings().tracearr.url, 'http://old.test');
    assert.strictEqual(getSettings().tracearr.apiKey, 'old_key');
  });

  it('refuses an address that answers 404 and keeps the old settings', async () => {
    getSettings().tracearr = { url: 'http://old.test', apiKey: 'old_key' };
    getServers.mock.restore();
    mock.method(axios, 'create', () => ({
      get: async () => {
        throw { response: { status: 404 } };
      },
      interceptors: { request: { use: () => 0 } },
    }));

    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/tracearr').send(body);

    assert.strictEqual(res.status, 500);
    assert.strictEqual(res.body.message, 'Unable to connect to Tracearr.');
    assert.strictEqual(getSettings().tracearr.url, 'http://old.test');
  });

  it('clears the settings without a connection test', async () => {
    getSettings().tracearr = { ...body };

    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post('/settings/tracearr').send({ url: '' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(getServers.mock.callCount(), 0);
    const stored = Object.fromEntries(
      Object.entries(getSettings().tracearr).filter(([, v]) => v !== undefined)
    );
    assert.deepStrictEqual(stored, {});
  });

  it('rejects a url without an api key', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post('/settings/tracearr')
      .send({ url: 'http://tracearr.test' });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'Tracearr API key is required.');
    assert.strictEqual(getServers.mock.callCount(), 0);
  });

  it('rejects non-admins', async () => {
    const agent = await loginAs('demo@seerr.dev');
    assert.strictEqual((await agent.get('/settings/tracearr')).status, 403);
    assert.strictEqual(
      (await agent.post('/settings/tracearr').send(body)).status,
      403
    );
  });

  it('is not part of the public settings', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post('/settings/tracearr').send(body);

    assert.ok(
      !JSON.stringify(getSettings().fullPublicSettings).includes('trr_pub_test')
    );
  });
});
