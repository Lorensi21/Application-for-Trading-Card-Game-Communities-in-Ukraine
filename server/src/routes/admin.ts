import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { idempotencyMiddleware } from '../middleware/idempotency';
import { requireAdminLevel } from '../middleware/rbac';
import { validate } from '../middleware/validate';
import { addCardSchema, cardParamSchema, priceSchema, removeListingSchema, uuidParamSchema } from '../schemas';

const staff = requireAdminLevel(['Moderator', 'Administrator', 'Super_Admin']);
const editors = requireAdminLevel(['Administrator', 'Super_Admin']);
const superOnly = requireAdminLevel(['Super_Admin']);

export const adminRouter = Router();

adminRouter.use(requireAuth);
adminRouter.get('/overview', staff, validate(), http.adminHome);
adminRouter.get('/users', staff, validate(), http.adminUsers);
adminRouter.get('/alerts', staff, validate(), http.adminAlerts);
adminRouter.get('/listings', staff, validate(), http.adminListings);
adminRouter.post('/users/:id/ban', superOnly, validate({ params: uuidParamSchema }), idempotencyMiddleware, http.banUser);
adminRouter.post('/users/:id/unban', superOnly, validate({ params: uuidParamSchema }), idempotencyMiddleware, http.unbanUser);
adminRouter.delete(
  '/listings/:id',
  staff,
  validate({ params: uuidParamSchema, body: removeListingSchema }),
  idempotencyMiddleware,
  http.removeListing,
);
adminRouter.post(
  '/cards/:cardId/price',
  editors,
  validate({ params: cardParamSchema, body: priceSchema }),
  idempotencyMiddleware,
  http.overridePrice,
);
adminRouter.post('/cards', editors, validate({ body: addCardSchema }), http.addCard);
