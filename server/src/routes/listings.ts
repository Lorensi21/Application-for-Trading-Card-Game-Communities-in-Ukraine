import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { idempotencyMiddleware } from '../middleware/idempotency';
import { financialLimiter } from '../middleware/rateLimiter';
import { requireRegisteredUser } from '../middleware/rbac';
import { validate } from '../middleware/validate';
import { createListingSchema, listingQuerySchema, uuidParamSchema } from '../schemas';

export const listingRouter = Router();

// The marketplace is for signed-in members only.
listingRouter.get('/', requireAuth, validate({ query: listingQuerySchema }), http.browseListings);
listingRouter.get('/:id', requireAuth, validate({ params: uuidParamSchema }), http.getListing);
listingRouter.post(
  '/',
  requireAuth,
  requireRegisteredUser,
  financialLimiter,
  validate({ body: createListingSchema }),
  idempotencyMiddleware,
  http.createListing,
);
listingRouter.post(
  '/:id/cancel',
  requireAuth,
  requireRegisteredUser,
  financialLimiter,
  validate({ params: uuidParamSchema }),
  idempotencyMiddleware,
  http.cancelListing,
);
