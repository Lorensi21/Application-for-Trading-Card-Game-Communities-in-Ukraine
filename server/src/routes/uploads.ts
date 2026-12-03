import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { uploadLimiter } from '../middleware/rateLimiter';
import { requireRegisteredUser } from '../middleware/rbac';
import { uploadImage } from '../middleware/upload';
import { validate } from '../middleware/validate';

export const uploadRouter = Router();

uploadRouter.post('/', requireAuth, requireRegisteredUser, uploadLimiter, uploadImage.single('image'), validate(), http.upload);
