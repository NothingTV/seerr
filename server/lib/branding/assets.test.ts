import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { IconVariant, LogoAsset } from '@server/lib/branding/constants';
import type * as SettingsModule from '@server/lib/settings';
import { after, before, beforeEach, describe, it } from 'node:test';
import type * as AssetsModule from './assets';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'branding-test-'));
process.env.CONFIG_DIRECTORY = tmp;

let a: typeof AssetsModule;
let settingsMod: typeof SettingsModule;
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
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const webp = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBPVP8 '),
]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

describe('branding assets', () => {
  before(async () => {
    a = await import('./assets');
    settingsMod = await import('@server/lib/settings');
  });

  beforeEach(async () => {
    await a.removeLogo('logo-full');
    await a.removeLogo('logo-stacked');
    await a.removeIcon();
  });

  after(async () => {
    await a.removeLogo('logo-full');
    await a.removeLogo('logo-stacked');
    await a.removeIcon();
    rmSync(tmp, { recursive: true, force: true });
  });

  const getBranding = () => settingsMod.getSettings().branding;

  describe('detectImageType', () => {
    it('detects formats', () => {
      assert.equal(a.detectImageType(png(1)), 'png');
      assert.equal(a.detectImageType(jpeg), 'jpeg');
      assert.equal(a.detectImageType(webp), 'webp');
      assert.equal(a.detectImageType(svg), 'svg');
      assert.equal(
        a.detectImageType(
          Buffer.from('<?xml version="1.0"?>\n<!-- c -->\n<svg></svg>')
        ),
        'svg'
      );
      assert.equal(a.detectImageType(Buffer.from('<html></html>')), null);
      assert.equal(a.detectImageType(Buffer.from([1, 2, 3, 4, 5, 6])), null);
    });

    it('skips the xml prolog before the svg root', () => {
      const detect = (text: string) => a.detectImageType(Buffer.from(text));
      assert.equal(
        detect(
          '\uFEFF <!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd">\n<svg/>'
        ),
        'svg'
      );
      assert.equal(
        detect('<!doctype svg [ <!ATTLIST svg a CDATA "]"> ] >\n<svg>'),
        'svg'
      );
      assert.equal(detect('<?XML version="1.0"?><svg>'), 'svg');
      assert.equal(detect('<!-- unterminated <svg></svg>'), null);
      assert.equal(detect('<!-- a --> text <svg></svg>'), null);
      assert.equal(detect('<svgx></svgx>'), null);
    });

    it('stays fast on crafted prologs', () => {
      const prologs = [
        ['<?xml', '?><?xml'],
        ['<!--', '--><!--'],
        ['<!doctype', '\t><!doctype'],
        ['<!doctype[', ']><!doctype['],
      ];
      for (const repeats of [26, 100_000]) {
        for (const [start, repeated] of prologs) {
          const began = performance.now();
          const result = a.detectImageType(
            Buffer.from(start + repeated.repeat(repeats))
          );
          assert.equal(result, null);
          assert.ok(
            performance.now() - began < 250,
            `${start} x${repeats} took too long`
          );
        }
      }
    });
  });

  describe('isSafeSvg', () => {
    it('rejects active content', () => {
      assert.equal(a.isSafeSvg(Buffer.from('<svg onload="x"></svg>')), false);
      assert.equal(a.isSafeSvg(Buffer.from('<svg><script/></svg>')), false);
      assert.equal(
        a.isSafeSvg(Buffer.from('<svg><a href="javascript:x"/></svg>')),
        false
      );
      assert.equal(a.isSafeSvg(svg), true);
    });

    it('rejects obfuscated payloads', () => {
      for (const payload of [
        '<svg><a href="&#106;avascript:x"/></svg>',
        '<svg><a href="java\tscript:x"/></svg>',
        '<svg><a href="java\nscript:x"/></svg>',
        '<svg><animate attributeName="href" values="&#x6a;avascript:x"/></svg>',
      ]) {
        assert.equal(a.isSafeSvg(Buffer.from(payload)), false, payload);
      }
    });
  });

  describe('pngSize', () => {
    it('reads IHDR dimensions', () => {
      assert.equal(a.pngSize(Buffer.alloc(10)), null);
      assert.equal(a.pngSize(Buffer.alloc(40)), null);
      const b = png(16);
      b.writeUInt32BE(8, 20);
      assert.deepEqual(a.pngSize(b), { width: 16, height: 8 });
    });
  });

  describe('logos', () => {
    it('replaces a logo of another format', async () => {
      const v1 = await a.saveLogo('logo-full', svg);
      const v2 = await a.saveLogo('logo-full', png(1));
      assert.notEqual(v1, v2);
      const files = readdirSync(a.brandingDir()).filter((f) =>
        f.startsWith('logo-full')
      );
      assert.deepEqual(files, ['logo-full.png']);
      const r = await a.resolveBrandingFile('logo-full');
      assert.equal(r?.contentType, 'image/png');
      assert.equal(r?.custom, true);
      assert.ok(getBranding().logoFull);
    });

    it('rejects invalid uploads and keeps the previous state', async () => {
      const version = await a.saveLogo('logo-full', svg);
      await assert.rejects(
        a.saveLogo('logo-full', Buffer.from([1, 2, 3, 4])),
        a.BrandingError
      );
      await assert.rejects(
        a.saveLogo('logo-full', Buffer.from('<svg onload="x"></svg>')),
        a.BrandingError
      );
      assert.equal(getBranding().logoFull, version);
      assert.ok(existsSync(path.join(a.brandingDir(), 'logo-full.svg')));
    });

    it('rejects unknown asset names without touching the disk', async () => {
      const before = readdirSync(tmp).sort();
      await assert.rejects(
        a.saveLogo('../x' as LogoAsset, svg),
        a.BrandingError
      );
      await assert.rejects(
        a.saveLogo('constructor' as LogoAsset, svg),
        a.BrandingError
      );
      await assert.rejects(a.removeLogo('../x' as LogoAsset), a.BrandingError);
      await assert.rejects(
        a.stageIconVariant('../x' as IconVariant, png(16)),
        a.BrandingError
      );
      assert.deepEqual(readdirSync(tmp).sort(), before);
      assert.ok(!existsSync(path.join(tmp, 'x.svg')));
    });

    it('falls back to the default when the file is missing', async () => {
      await a.saveLogo('logo-stacked', svg);
      rmSync(path.join(a.brandingDir(), 'logo-stacked.svg'));
      const r = await a.resolveBrandingFile('logo-stacked');
      assert.equal(r?.custom, false);
      assert.equal(r?.contentType, 'image/svg+xml');
      assert.ok(r?.filePath.endsWith(path.join('public', 'logo_stacked.svg')));
      assert.ok(existsSync(r!.filePath));
    });

    it('removeLogo restores the default', async () => {
      await a.saveLogo('logo-full', svg);
      await a.removeLogo('logo-full');
      assert.equal(getBranding().logoFull, undefined);
      assert.equal((await a.resolveBrandingFile('logo-full'))?.custom, false);
    });
  });

  describe('icons', () => {
    it('rejects wrong size and non-PNG', async () => {
      await assert.rejects(
        a.stageIconVariant('icon-32', png(16)),
        a.BrandingError
      );
      await assert.rejects(a.stageIconVariant('icon-32', svg), a.BrandingError);
    });

    it('does not commit an incomplete set', async () => {
      for (const [v, s] of ICONS.slice(0, 7)) {
        await a.stageIconVariant(v, png(s));
      }
      await assert.rejects(a.commitIcon(), a.BrandingError);
      assert.equal(getBranding().icon, undefined);
      assert.equal((await a.resolveBrandingFile('icon-32'))?.custom, false);
    });

    it('keeps the previous icon when a later commit is incomplete', async () => {
      for (const [v, s] of ICONS) {
        await a.stageIconVariant(v, png(s));
      }
      const version = await a.commitIcon();
      await a.stageIconVariant('icon-16', png(16));
      await assert.rejects(a.commitIcon(), a.BrandingError);
      assert.equal(getBranding().icon, version);
      assert.equal((await a.resolveBrandingFile('icon-32'))?.custom, true);
    });

    it('commits a full set and removes it again', async () => {
      for (const [v, s] of ICONS) {
        await a.stageIconVariant(v, png(s));
      }
      await a.commitIcon();
      assert.ok(getBranding().icon);
      for (const [v] of ICONS) {
        const r = await a.resolveBrandingFile(v);
        assert.equal(r?.custom, true);
        assert.equal(r?.contentType, 'image/png');
      }
      assert.ok(!existsSync(path.join(a.brandingDir(), '.staging')));

      await a.removeIcon();
      assert.equal(getBranding().icon, undefined);
      assert.equal((await a.resolveBrandingFile('icon-32'))?.custom, false);
    });
  });

  describe('resolveBrandingFile', () => {
    it('only resolves allow-listed names', async () => {
      for (const name of [
        '../settings.json',
        'favicon',
        'constructor',
        '__proto__',
        'toString',
        '',
      ]) {
        assert.equal(await a.resolveBrandingFile(name), null, name);
      }
    });
  });
});
