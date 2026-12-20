import {
  BrandingError,
  commitIcon,
  removeIcon,
  removeLogo,
  saveLogo,
  stageIconVariant,
} from '@server/lib/branding/assets';
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_GRADIENT_END_COLOR,
  ICON_VARIANTS,
  LOGO_ASSETS,
  type IconVariant,
  type LogoAsset,
} from '@server/lib/branding/constants';
import { isHexColor } from '@server/lib/branding/palette';
import { getSettings } from '@server/lib/settings';
import type { NextFunction, Request, Response } from 'express';
import { Router, raw } from 'express';

const brandingRoutes = Router();

const logoBody = raw({ type: 'image/*', limit: '5mb' });
const iconBody = raw({ type: 'image/png', limit: '2mb' });

const bodyBuffer = (req: Request): Buffer => {
  const body: unknown = req.body;
  // express.json() turns a JSON upload into an array or object, never a Buffer
  if (Array.isArray(body) || !Buffer.isBuffer(body) || body.length === 0) {
    throw new BrandingError('No image was provided.');
  }
  return body;
};

// Route handlers are async; forward rejections (including BrandingError) to the error handler
const handle =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

brandingRoutes.get('/', (_req, res) => {
  res.status(200).json(getSettings().branding);
});

brandingRoutes.post(
  '/',
  handle(async (req, res) => {
    const settings = getSettings();
    const branding = { ...settings.branding };

    for (const key of ['accentColor', 'gradientEndColor'] as const) {
      if (!(key in (req.body ?? {}))) {
        continue;
      }
      const value = req.body[key];
      const stockDefault =
        key === 'accentColor'
          ? DEFAULT_ACCENT_COLOR
          : DEFAULT_GRADIENT_END_COLOR;
      // The stock colour is the absence of a setting (keeps the stock palette)
      if (value === null) {
        delete branding[key];
      } else if (isHexColor(value)) {
        if (value.toLowerCase() === stockDefault) {
          delete branding[key];
        } else {
          branding[key] = value.toLowerCase();
        }
      } else {
        throw new BrandingError('Invalid colour.');
      }
    }

    settings.branding = branding;
    await settings.save();
    res.status(200).json(settings.branding);
  })
);

for (const asset of Object.keys(LOGO_ASSETS) as LogoAsset[]) {
  brandingRoutes.put(
    `/${asset}`,
    logoBody,
    handle(async (req, res) => {
      await saveLogo(asset, bodyBuffer(req));
      res.status(200).json(getSettings().branding);
    })
  );

  brandingRoutes.delete(
    `/${asset}`,
    handle(async (_req, res) => {
      await removeLogo(asset);
      res.status(200).json(getSettings().branding);
    })
  );
}

brandingRoutes.put(
  '/icon/:variant',
  iconBody,
  handle(async (req, res) => {
    const variant = String(req.params.variant);
    if (!Object.prototype.hasOwnProperty.call(ICON_VARIANTS, variant)) {
      res.status(404).json({ message: 'Unknown icon variant.' });
      return;
    }
    await stageIconVariant(variant as IconVariant, bodyBuffer(req));
    res.status(204).send();
  })
);

brandingRoutes.post(
  '/icon',
  handle(async (_req, res) => {
    await commitIcon();
    res.status(200).json(getSettings().branding);
  })
);

brandingRoutes.delete(
  '/icon',
  handle(async (_req, res) => {
    await removeIcon();
    res.status(200).json(getSettings().branding);
  })
);

export default brandingRoutes;
