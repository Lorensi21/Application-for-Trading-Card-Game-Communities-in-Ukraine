import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { scannerLimiter } from '../middleware/rateLimiter';
import { uploadImage } from '../middleware/upload';
import { validate } from '../middleware/validate';

export const scannerRouter = Router();

// Scanning is for signed-in members. scannerLimiter is an 8-per-minute burst guard per user; the real allowance
// (20 scans a day per account) is enforced in scan_usage.
scannerRouter.post('/scan', requireAuth, scannerLimiter, uploadImage.single('image'), validate(), http.scan);
scannerRouter.get('/quota', requireAuth, validate(), http.scanQuota);
