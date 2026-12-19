import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import type * as SettingsModule from '@server/lib/settings';
import type { Express, NextFunction, Request, Response } from 'express';
import type supertest from 'supertest';
import type TestAgent from 'supertest/lib/agent';

// Keep settings.json out of the repo's config folder. The modules read
// CONFIG_DIRECTORY on import, so they are imported dynamically below.
const tmp = mkdtempSync(path.join(os.tmpdir(), 'announcement-routes-'));
process.env.CONFIG_DIRECTORY = tmp;

let app: Express;
let settingsMod: typeof SettingsModule;
let request: typeof supertest;

const BASE = '/api/v1/settings/announcement';

async function loginAs(email: string): Promise<TestAgent> {
  settingsMod.getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

describe('settings/announcement', () => {
  before(async () => {
    settingsMod = await import('@server/lib/settings');
    request = (await import('supertest')).default;
    const express = (await import('express')).default;
    const session = (await import('express-session')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const OpenApiValidator = await import('express-openapi-validator');
    const { checkUser, isAuthenticated } =
      await import('@server/middleware/auth');
    const { Permission } = await import('@server/lib/permissions');
    const authRoutes = (await import('@server/routes/auth')).default;
    const settingsRoutes = (await import('.')).default;
    const { seedTestDb } = await import('@server/utils/seedTestDb');
    await seedTestDb();

    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(session({ secret: 's', resave: false, saveUninitialized: false }));
    app.use(checkUser);
    app.use('/auth', authRoutes);
    app.use(
      OpenApiValidator.middleware({
        apiSpec: path.join(__dirname, '../../../seerr-api.yml'),
        validateRequests: true,
        ignorePaths: (p: string) => !p.startsWith('/api/v1'),
      })
    );
    app.get('/api/v1/settings/public', (_req, res) => {
      res.status(200).json(settingsMod.getSettings().fullPublicSettings);
    });
    app.use(
      '/api/v1/settings',
      isAuthenticated(Permission.ADMIN),
      settingsRoutes
    );
    app.use(
      (
        err: { status?: number; message?: string },
        _req: Request,
        res: Response,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _next: NextFunction
      ) => {
        res.status(err.status ?? 500).json({ message: err.message });
      }
    );
  });

  beforeEach(() => {
    settingsMod.getSettings().announcement = { message: '' };
  });

  after(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('refuses non-admins', async () => {
    const agent = await loginAs('demo@seerr.dev');
    assert.strictEqual((await agent.get(BASE)).status, 403);
    const res = await agent.post(BASE).send({ message: 'Hi' });
    assert.strictEqual(res.status, 403);
    assert.strictEqual(settingsMod.getSettings().announcement.message, '');
  });

  it('returns the current message to admins', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.get(BASE);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { message: '' });
  });

  it('trims and stores the message', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.post(BASE).send({ message: '  Hallo  ' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { message: 'Hallo' });
    assert.strictEqual(settingsMod.getSettings().announcement.message, 'Hallo');
  });

  it('accepts exactly the maximum length and rejects one more', async () => {
    const agent = await loginAs('admin@seerr.dev');
    let res = await agent.post(BASE).send({ message: 'a'.repeat(500) });
    assert.strictEqual(res.status, 200);

    res = await agent.post(BASE).send({ message: 'b'.repeat(501) });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'Message is too long.');
    assert.strictEqual(
      settingsMod.getSettings().announcement.message,
      'a'.repeat(500)
    );
  });

  it('rejects a non-string message', async () => {
    const agent = await loginAs('admin@seerr.dev');
    for (const body of [{ message: 5 }, { message: null }, {}]) {
      const res = await agent.post(BASE).send(body);
      assert.strictEqual(res.status, 400);
    }
  });

  it('does not expose the message in the public settings', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent.post(BASE).send({ message: 'Secret banner text' });
    const res = await request(app).get('/api/v1/settings/public');
    assert.strictEqual(res.status, 200);
    assert.ok(!JSON.stringify(res.body).includes('Secret banner text'));
  });
});
