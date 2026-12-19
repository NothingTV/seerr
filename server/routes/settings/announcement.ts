import { ANNOUNCEMENT_MAX_LENGTH } from '@server/lib/branding/constants';
import { getSettings } from '@server/lib/settings';
import { Router } from 'express';

const announcementRoutes = Router();

announcementRoutes.get('/', (_req, res) => {
  res.status(200).json({ message: getSettings().announcement.message });
});

announcementRoutes.post('/', async (req, res, next) => {
  const message = req.body?.message;
  if (typeof message !== 'string') {
    return next({ status: 400, message: 'Message must be a string.' });
  }

  const trimmed = message.trim();
  if (trimmed.length > ANNOUNCEMENT_MAX_LENGTH) {
    return next({ status: 400, message: 'Message is too long.' });
  }

  const settings = getSettings();
  settings.announcement = { message: trimmed };
  await settings.save();

  return res.status(200).json({ message: trimmed });
});

export default announcementRoutes;
