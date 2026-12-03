import { Router } from 'express';
import * as http from '../controllers';
import { authenticateOptional } from '../middleware/auth';
import { idempotencyMiddleware } from '../middleware/idempotency';
import { financialLimiter } from '../middleware/rateLimiter';
import { validate } from '../middleware/validate';
import { webhookSchema } from '../schemas';

export const webhookRouter = Router();

webhookRouter.post(
  '/shipment',
  // Authenticate first so signed-in buyers and sellers each get their own allowance instead of sharing one per IP.
  authenticateOptional,
  financialLimiter,
  http.acceptWebhook,
  validate({ body: webhookSchema }),
  idempotencyMiddleware,
  http.shipmentWebhook,
);
