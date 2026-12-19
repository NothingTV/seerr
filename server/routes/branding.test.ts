import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import type * as AssetsModule from '@server/lib/branding/assets';
import type * as SettingsModule from '@server/lib/settings';
import type { Express } from 'express';
import type supertest from 'supertest';
import type { Response } from 'supertest';

// Keep custom files out of the repo's config folder (modules read it on import).
// The dot in the folder name guards against sendFile ignoring dot-folders.
const tmp = mkdtempSync(path.join(os.tmpdir(), '.branding-public-'));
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

const publicFile = (name: string): Buffer =>
  readFileSync(path.join(__dirname, '../../public', name));

let app: Express;
let settingsMod: typeof SettingsModule;
let assets: typeof AssetsModule;
let request: typeof supertest;

const binary = (
  res: Response,
  cb: (err: Error | null, body: Buffer) => void
) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => cb(null, Buffer.concat(chunks)));
};

const setCustomIcon = async () => {
  for (const [variant, size] of ICONS) {
    await assets.stageIconVariant(variant, png(size));
  }
  await assets.commitIcon();
};

describe('public branding delivery', () => {
  before(async () => {
    settingsMod = await import('@server/lib/settings');
    assets = await import('@server/lib/branding/assets');
    request = (await import('supertest')).default;
    const express = (await import('express')).default;
    const {
      default: brandingRoutes,
      manifestHandler,
      faviconHandler,
    } = await import('./branding');

    app = express();
    app.use('/branding', brandingRoutes);
    app.get('/site.webmanifest', manifestHandler);
    app.get('/favicon.ico', faviconHandler);
  });

  beforeEach(async () => {
    await assets.removeIcon();
    settingsMod.getSettings().branding = {};
  });

  after(async () => {
    await assets.removeIcon();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('serves the default logo with SVG hardening headers', async () => {
    const res = await request(app)
      .get('/branding/logo-full')
      .buffer()
      .parse(binary);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^image\/svg\+xml/);
    assert.ok((res.body as Buffer).equals(publicFile('logo_full.svg')));
    assert.strictEqual(
      res.headers['content-security-policy'],
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
    );
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(res.headers['cache-control'], 'no-cache');
  });

  it('only caches long when the url is versioned', async () => {
    const res = await request(app).get('/branding/logo-full?v=abc');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['cache-control'], 'public, max-age=86400');
  });

  it('serves a custom SVG logo from a dot-folder with hardening headers', async () => {
    await assets.saveLogo(
      'logo-full',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    );
    const res = await request(app)
      .get('/branding/logo-full')
      .buffer()
      .parse(binary);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^image\/svg\+xml/);
    assert.match((res.body as Buffer).toString(), /^<svg/);
    assert.strictEqual(
      res.headers['content-security-policy'],
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
    );
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    await assets.removeLogo('logo-full');
  });

  it('serves a custom icon as PNG without the SVG headers', async () => {
    await setCustomIcon();
    const res = await request(app)
      .get('/branding/icon-192')
      .buffer()
      .parse(binary);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^image\/png/);
    assert.ok((res.body as Buffer).equals(png(192)));
    assert.strictEqual(res.headers['content-security-policy'], undefined);
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
  });

  it('returns 404 for unknown names and path tricks', async () => {
    for (const name of ['nope', '..%2Fsettings.json', '__proto__']) {
      const res = await request(app).get(`/branding/${name}`);
      assert.strictEqual(res.status, 404, name);
    }
  });

  it('builds the manifest from the static file', async () => {
    const original = JSON.parse(publicFile('site.webmanifest').toString());
    settingsMod.getSettings().main.applicationTitle = 'My Seerr';

    const res = await request(app).get('/site.webmanifest');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^application\/manifest\+json/);
    assert.strictEqual(res.headers['cache-control'], 'no-cache');
    assert.strictEqual(res.body.name, 'My Seerr');
    assert.strictEqual(res.body.short_name, 'My Seerr');
    assert.deepStrictEqual(
      res.body.icons.map((i: { src: string }) => i.src),
      [
        '/branding/icon-192',
        '/branding/icon-192-maskable',
        '/branding/icon-512',
        '/branding/icon-512-maskable',
      ]
    );
    assert.deepStrictEqual(res.body.shortcuts, original.shortcuts);
    assert.strictEqual(res.body.display, original.display);
    assert.strictEqual(res.body.theme_color, original.theme_color);
  });

  it('versions manifest icon urls when a custom icon is set', async () => {
    await setCustomIcon();
    const version = settingsMod.getSettings().branding.icon;
    assert.ok(version);

    const res = await request(app).get('/site.webmanifest');
    for (const icon of res.body.icons) {
      assert.match(icon.src, /^\/branding\/icon-[\w-]+\?v=/);
      assert.ok(icon.src.endsWith(`?v=${version}`));
    }
  });

  it('serves the default favicon.ico without a custom icon', async () => {
    const res = await request(app).get('/favicon.ico').buffer().parse(binary);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['cache-control'], 'no-cache');
    assert.ok((res.body as Buffer).equals(publicFile('favicon.ico')));
  });

  it('serves the 32px PNG as favicon with a custom icon', async () => {
    await setCustomIcon();
    const res = await request(app).get('/favicon.ico').buffer().parse(binary);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^image\/png/);
    assert.ok((res.body as Buffer).equals(png(32)));
  });
});
