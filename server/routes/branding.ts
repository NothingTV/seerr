import { resolveBrandingFile } from '@server/lib/branding/assets';
import { getSettings } from '@server/lib/settings';
import type { Request, Response } from 'express';
import { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';

const publicDir = path.join(__dirname, '../../public');

const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

const MANIFEST_ICONS: Record<string, string> = {
  '192x192:any': 'icon-192',
  '192x192:maskable': 'icon-192-maskable',
  '512x512:any': 'icon-512',
  '512x512:maskable': 'icon-512-maskable',
};

const brandingRoutes = Router();

brandingRoutes.get('/:name', async (req, res, next) => {
  try {
    const file = await resolveBrandingFile(req.params.name);
    if (!file) {
      return res.status(404).end();
    }

    res.type(file.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (file.contentType === 'image/svg+xml') {
      // Primary defence for uploaded SVGs: no script, no network, no framing tricks
      res.setHeader('Content-Security-Policy', SVG_CSP);
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
    return res.sendFile(file.filePath, (err) => {
      if (err) next(err);
    });
  } catch (e) {
    return next(e);
  }
});

export const manifestHandler = async (
  _req: Request,
  res: Response,
  next: (err?: unknown) => void
) => {
  try {
    const manifest = JSON.parse(
      await fs.readFile(path.join(publicDir, 'site.webmanifest'), 'utf-8')
    );
    const settings = getSettings();
    const version = settings.branding.icon;
    const title = settings.main.applicationTitle;

    manifest.name = title;
    manifest.short_name = title;
    if (Array.isArray(manifest.icons)) {
      for (const icon of manifest.icons) {
        const variant = MANIFEST_ICONS[`${icon.sizes}:${icon.purpose}`];
        if (variant) {
          icon.src = `/branding/${variant}${
            version ? `?v=${encodeURIComponent(version)}` : ''
          }`;
        }
      }
    }

    res.setHeader('Content-Type', 'application/manifest+json');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(JSON.stringify(manifest));
  } catch (e) {
    next(e);
  }
};

export const faviconHandler = async (
  _req: Request,
  res: Response,
  next: (err?: unknown) => void
) => {
  try {
    res.setHeader('Cache-Control', 'no-cache');
    if (getSettings().branding.icon) {
      const file = await resolveBrandingFile('icon-32');
      if (file?.custom) {
        res.type('image/png');
        return res.sendFile(file.filePath, (err) => {
          if (err) next(err);
        });
      }
    }
    res.type('image/x-icon');
    return res.sendFile(path.join(publicDir, 'favicon.ico'), (err) => {
      if (err) next(err);
    });
  } catch (e) {
    return next(e);
  }
};

export default brandingRoutes;
