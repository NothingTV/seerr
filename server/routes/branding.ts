import { resolveBrandingFile } from '@server/lib/branding/assets';
import { getSettings } from '@server/lib/settings';
import type { Request, Response } from 'express';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'fs/promises';
import path from 'path';

const publicDir = path.join(__dirname, '../../public');

// These handlers read from disk, so they are rate limited like the logs route.
// Generous, because one page load fetches several files and users behind a
// proxy may share one address.
export const brandingRateLimit = rateLimit({ windowMs: 60 * 1000, max: 1000 });

const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

const MANIFEST_ICONS: Record<string, string> = {
  '192x192:any': 'icon-192',
  '192x192:maskable': 'icon-192-maskable',
  '512x512:any': 'icon-512',
  '512x512:maskable': 'icon-512-maskable',
};

// sendFile ignores paths with a dot-folder unless the file is given relative to a root
const sendBrandingFile = (
  res: Response,
  filePath: string,
  next: (err?: unknown) => void
) =>
  res.sendFile(
    path.basename(filePath),
    { root: path.dirname(filePath) },
    (err) => {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (
        err &&
        !res.headersSent &&
        code !== 'ECONNABORTED' &&
        code !== 'EPIPE'
      ) {
        next(err);
      }
    }
  );

const brandingRoutes = Router();

brandingRoutes.get('/:name', async (req, res, next) => {
  try {
    const file = await resolveBrandingFile(req.params.name);
    if (!file) {
      return res.status(404).end();
    }

    res.type(file.contentType);
    // Only versioned urls can be cached safely; others revalidate via ETag
    res.setHeader(
      'Cache-Control',
      req.query.v ? 'public, max-age=86400' : 'no-cache'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (file.contentType === 'image/svg+xml') {
      // Primary defence for uploaded SVGs: no script, no network, no framing tricks
      res.setHeader('Content-Security-Policy', SVG_CSP);
    }
    return sendBrandingFile(res, file.filePath, next);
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
        return sendBrandingFile(res, file.filePath, next);
      }
    }
    res.type('image/x-icon');
    return sendBrandingFile(res, path.join(publicDir, 'favicon.ico'), next);
  } catch (e) {
    return next(e);
  }
};

export default brandingRoutes;
