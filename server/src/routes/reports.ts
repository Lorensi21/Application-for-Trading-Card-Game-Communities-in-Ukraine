import { Router } from 'express';
import * as http from '../controllers';
import { requireAuth } from '../middleware/auth';
import { idempotencyMiddleware } from '../middleware/idempotency';
import { financialLimiter } from '../middleware/rateLimiter';
import { requireAdminLevel, requireRegisteredUser } from '../middleware/rbac';
import { validate } from '../middleware/validate';
import { reportSchema, reportsQuerySchema, resolveSchema, uuidParamSchema } from '../schemas';

export const reportRouter = Router();

const staff = requireAdminLevel(['Moderator', 'Administrator', 'Super_Admin']);

reportRouter.post(
  '/',
  requireAuth,
  requireRegisteredUser,
  financialLimiter,
  validate({ body: reportSchema }),
  idempotencyMiddleware,
  http.createReport,
);
reportRouter.get('/', requireAuth, staff, validate({ query: reportsQuerySchema }), http.adminReports);
reportRouter.get('/mine', requireAuth, requireRegisteredUser, validate(), http.myReports);
reportRouter.post(
  '/:id/resolve',
  requireAuth,
  staff,
  validate({ params: uuidParamSchema, body: resolveSchema }),
  idempotencyMiddleware,
  http.resolveReport,
);
