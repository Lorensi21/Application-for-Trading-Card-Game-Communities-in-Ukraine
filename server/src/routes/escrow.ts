import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { idempotencyMiddleware } from '../middleware/idempotency';
import { financialLimiter, lookupLimiter } from '../middleware/rateLimiter';
import { requireRegisteredUser } from '../middleware/rbac';
import { validate } from '../middleware/validate';
import { checkoutSchema, npBranchesQuerySchema, npCitiesQuerySchema } from '../schemas';

export const escrowRouter = Router();

escrowRouter.use(requireAuth, requireRegisteredUser);
escrowRouter.get('/np/cities', lookupLimiter, validate({ query: npCitiesQuerySchema }), http.novaPoshtaCities);
escrowRouter.get('/np/branches', lookupLimiter, validate({ query: npBranchesQuerySchema }), http.novaPoshtaBranches);
escrowRouter.get('/orders', validate(), http.myOrders);
escrowRouter.post('/checkout', financialLimiter, validate({ body: checkoutSchema }), idempotencyMiddleware, http.checkout);
