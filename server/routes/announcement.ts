import { getSettings } from '@server/lib/settings';
import { Router } from 'express';

const announcementRoutes = Router();

announcementRoutes.get('/', (_req, res) => {
  res.status(200).json({ message: getSettings().announcement.message });
});

export default announcementRoutes;
