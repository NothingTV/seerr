import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import type * as AssetsModule from '@server/lib/branding/assets';
import type * as SettingsModule from '@server/lib/settings';
import type { Express, NextFunction, Request, Response } from 'express';
import type supertest from 'supertest';
import type TestAgent from 'supertest/lib/agent';

// Keep every file the routes write out of the repo's config folder. The modules
// read CONFIG_DIRECTORY on import, so they are imported dynamically below.
const tmp = mkdtempSync(path.join(os.tmpdir(), 'branding-routes-'));
process.env.CONFIG_DIRECTORY = tmp;

const ICONS = [
  ['icon-16', 16],
  ['icon-32', 32],
  ['icon-180', 180],
  ['icon-192', 192],
  ['icon-512', 512],
  ['icon-192-maskable', 192],
  ['icon-512-maskable', 512],
  ['icon-login', 64],
] as const;

const png = (size: number): Buffer => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(size, 16);
  b.writeUInt32BE(size, 20);
  return b;
};
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

let app: Express;
let settingsMod: typeof SettingsModule;
let assets: typeof AssetsModule;
let request: typeof supertest;

const BASE = '/api/v1/settings/branding';

async function loginAs(email: string): Promise<TestAgent> {
  settingsMod.getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

describe('settings/branding', () => {
  before(async () => {
    settingsMod = await import('@server/lib/settings');
    assets = await import('@server/lib/branding/assets');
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
    // Same request validation as the real app, for the /api/v1 mount only
    app.use(
      OpenApiValidator.middleware({
        apiSpec: path.join(__dirname, '../../../seerr-api.yml'),
        validateRequests: true,
        ignorePaths: (p: string) => !p.startsWith('/api/v1'),
      })
    );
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

  beforeEach(async () => {
    await assets.removeLogo('logo-full');
    await assets.removeLogo('logo-stacked');
    await assets.removeIcon();
    settingsMod.getSettings().branding = {};
  });

  after(async () => {
    await assets.removeLogo('logo-full');
    await assets.removeLogo('logo-stacked');
    await assets.removeIcon();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('refuses non-admins', async () => {
    const agent = await loginAs('demo@seerr.dev');
    const res = await agent.get(BASE);
    assert.strictEqual(res.status, 403);
  });

  it('returns the branding settings to admins', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.get(BASE);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, {});
  });

  it('sets, validates and clears colours', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const s = settingsMod.getSettings();

    let res = await agent.post(BASE).send({ accentColor: '#10B981' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.accentColor, '#10b981');
    assert.strictEqual(s.branding.accentColor, '#10b981');

    res = await agent.post(BASE).send({ gradientEndColor: '#0EA5E9' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(s.branding.accentColor, '#10b981');
    assert.strictEqual(s.branding.gradientEndColor, '#0ea5e9');

    res = await agent.post(BASE).send({ accentColor: 'red' });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'Invalid colour.');
    assert.strictEqual(s.branding.accentColor, '#10b981');

    res = await agent.post(BASE).send({ accentColor: null });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(s.branding.accentColor, undefined);
    assert.strictEqual(s.branding.gradientEndColor, '#0ea5e9');
  });

  it('treats the stock colours as unset', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const s = settingsMod.getSettings();

    let res = await agent
      .post(BASE)
      .send({ accentColor: '#10b981', gradientEndColor: '#0ea5e9' });
    assert.strictEqual(res.status, 200);

    res = await agent.post(BASE).send({ accentColor: '#4F46E5' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(s.branding.accentColor, undefined);
    assert.strictEqual(res.body.accentColor, undefined);

    res = await agent.post(BASE).send({ gradientEndColor: '#9333EA' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(s.branding.gradientEndColor, undefined);

    s.branding = {};
  });

  it('accepts an SVG logo through the request validator', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .put(`${BASE}/logo-full`)
      .set('Content-Type', 'image/svg+xml')
      .send(svg);
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.logoFull);
    assert.strictEqual(
      settingsMod.getSettings().branding.logoFull,
      res.body.logoFull
    );
    assert.ok(existsSync(path.join(tmp, 'branding', 'logo-full.svg')));
  });

  it('rejects unsafe SVG, non-images and oversized logos', async () => {
    const agent = await loginAs('admin@seerr.dev');

    let res = await agent
      .put(`${BASE}/logo-stacked`)
      .set('Content-Type', 'image/svg+xml')
      .send(Buffer.from('<svg><script>alert(1)</script></svg>'));
    assert.strictEqual(res.status, 400);

    res = await agent
      .put(`${BASE}/logo-stacked`)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('not an image'));
    assert.strictEqual(res.status, 400);

    res = await agent
      .put(`${BASE}/logo-stacked`)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(6 * 1024 * 1024));
    assert.strictEqual(res.status, 413);

    res = await agent
      .put(`${BASE}/logo-stacked`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(['<svg>']));
    assert.ok(res.status >= 400 && res.status < 500, String(res.status));
    assert.strictEqual(
      settingsMod.getSettings().branding.logoStacked,
      undefined
    );
  });

  it('removes a logo', async () => {
    const agent = await loginAs('admin@seerr.dev');
    await agent
      .put(`${BASE}/logo-full`)
      .set('Content-Type', 'image/svg+xml')
      .send(svg);
    const res = await agent.delete(`${BASE}/logo-full`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.logoFull, undefined);
    assert.ok(!existsSync(path.join(tmp, 'branding', 'logo-full.svg')));
  });

  it('stages eight variants and commits the icon', async () => {
    const agent = await loginAs('admin@seerr.dev');
    for (const [variant, size] of ICONS) {
      const res = await agent
        .put(`${BASE}/icon/${variant}`)
        .set('Content-Type', 'image/png')
        .send(png(size));
      assert.strictEqual(res.status, 204, variant);
    }
    const res = await agent.post(`${BASE}/icon`);
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.icon);
    assert.strictEqual(settingsMod.getSettings().branding.icon, res.body.icon);
  });

  it('answers 404 for an unknown icon variant', async () => {
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .put(`${BASE}/icon/icon-99`)
      .set('Content-Type', 'image/png')
      .send(png(16));
    assert.strictEqual(res.status, 404);
  });

  it('rejects a commit with nothing staged and a wrongly sized variant', async () => {
    const agent = await loginAs('admin@seerr.dev');
    let res = await agent.post(`${BASE}/icon`);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(settingsMod.getSettings().branding.icon, undefined);

    res = await agent
      .put(`${BASE}/icon/icon-32`)
      .set('Content-Type', 'image/png')
      .send(png(16));
    assert.strictEqual(res.status, 400);
  });

  it('removes the icon', async () => {
    const agent = await loginAs('admin@seerr.dev');
    for (const [variant, size] of ICONS) {
      await agent
        .put(`${BASE}/icon/${variant}`)
        .set('Content-Type', 'image/png')
        .send(png(size));
    }
    await agent.post(`${BASE}/icon`);
    const res = await agent.delete(`${BASE}/icon`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.icon, undefined);
    assert.strictEqual(settingsMod.getSettings().branding.icon, undefined);
  });
});
