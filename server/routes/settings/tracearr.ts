import TracearrAPI, { resetTracearrState } from '@server/api/tracearr';
import type { TracearrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { Router } from 'express';

const tracearrRoutes = Router();

const clean = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

tracearrRoutes.get('/', (_req, res) => {
  res.status(200).json(getSettings().tracearr);
});

tracearrRoutes.post('/', async (req, res, next) => {
  const settings = getSettings();

  const candidate: TracearrSettings = {
    url: clean(req.body?.url),
    apiKey: clean(req.body?.apiKey),
    externalUrl: clean(req.body?.externalUrl),
  };

  if (candidate.url) {
    if (!candidate.apiKey) {
      return next({ status: 400, message: 'Tracearr API key is required.' });
    }

    try {
      await new TracearrAPI(candidate).getServers();
    } catch (e) {
      logger.error('Something went wrong testing Tracearr connection', {
        label: 'Tracearr',
        errorMessage: e.message,
      });
      return next({ status: 500, message: 'Unable to connect to Tracearr.' });
    }
  }

  settings.tracearr = candidate;
  await settings.save();
  resetTracearrState();

  return res.status(200).json(settings.tracearr);
});

export default tracearrRoutes;
