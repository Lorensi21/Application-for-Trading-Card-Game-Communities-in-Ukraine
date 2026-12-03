import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { uploadLimiter } from '../middleware/rateLimiter';
import { requireRegisteredUser } from '../middleware/rbac';
import { uploadImage } from '../middleware/upload';
import { validate } from '../middleware/validate';
import { conditionSchema, portfolioHistoryQuerySchema, portfolioItemSchema, uuidParamSchema } from '../schemas';

export const portfolioRouter = Router();

portfolioRouter.use(requireAuth, requireRegisteredUser);
portfolioRouter.get('/', validate(), http.getPortfolio);
portfolioRouter.get('/history', validate({ query: portfolioHistoryQuerySchema }), http.portfolioHistory);
portfolioRouter.post('/items', validate({ body: portfolioItemSchema }), http.addPortfolioItem);
portfolioRouter.patch('/items/:id', validate({ params: uuidParamSchema, body: conditionSchema }), http.updatePortfolioItem);
portfolioRouter.delete('/items/:id', validate({ params: uuidParamSchema }), http.removePortfolioItem);
portfolioRouter.post(
  '/items/:id/photos',
  uploadLimiter,
  uploadImage.single('image'),
  validate({ params: uuidParamSchema }),
  http.addPortfolioPhoto,
);
