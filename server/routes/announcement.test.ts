import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type * as SettingsModule from '@server/lib/settings';
import type { Express, NextFunction, Request, Response } from 'express';
import type supertest from 'supertest';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'announcement-user-routes-'));
process.env.CONFIG_DIRECTORY = tmp;

let app: Express;
let settingsMod: typeof SettingsModule;
let request: typeof supertest;

describe('announcement', () => {
  before(async () => {
    settingsMod = await import('@server/lib/settings');
    request = (await import('supertest')).default;
    const express = (await import('express')).default;
    const session = (await import('express-session')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const OpenApiValidator = await import('express-openapi-validator');
    const { checkUser, isAuthenticated } =
      await import('@server/middleware/auth');
    const authRoutes = (await import('@server/routes/auth')).default;
    const announcementRoutes = (await import('./announcement')).default;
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
        apiSpec: path.join(__dirname, '../../seerr-api.yml'),
        validateRequests: true,
        ignorePaths: (p: string) => !p.startsWith('/api/v1'),
      })
    );
    app.use('/api/v1/announcement', isAuthenticated(), announcementRoutes);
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

  after(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns the message to a regular signed-in user', async () => {
    const settings = settingsMod.getSettings();
    settings.main.localLogin = true;
    settings.announcement = { message: 'Maintenance tonight' };

    const agent = request.agent(app);
    const login = await agent
      .post('/auth/local')
      .send({ email: 'demo@seerr.dev', password: 'test1234' });
    assert.strictEqual(login.status, 200);

    const res = await agent.get('/api/v1/announcement');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { message: 'Maintenance tonight' });
  });

  it('does not serve anonymous requests', async () => {
    const res = await request(app).get('/api/v1/announcement');
    assert.notStrictEqual(res.status, 200);
    assert.ok([401, 403].includes(res.status));
  });
});
