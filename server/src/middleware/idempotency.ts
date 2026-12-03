import type { NextFunction, Request, Response } from 'express';
import { pool } from '../config/db';
import {
  completeIdempotency,
  deleteIdempotency,
  findIdempotency,
  insertIdempotencyPlaceholder,
} from '../repositories/idempotencyRepository';
import { AppError } from '../utils/errors';
import { clientKey } from './rateLimiter';
import { sha256, stableStringify } from '../utils/hash';

export async function idempotencyMiddleware(req: Request, res: Response, next: NextFunction) {
  try {
    const key = req.get('Idempotency-Key')?.trim() ?? '';
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) {
      throw new AppError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Send an Idempotency-Key header of 8–128 letters, numbers, underscores, or hyphens',
      );
    }
    const actorScope = req.authUser ? `user:${req.authUser.id}` : req.webhookTrusted ? 'webhook' : `ip:${clientKey(req)}`;
    const endpoint = `${req.method} ${req.baseUrl}${req.path}`;
    const requestHash = sha256(stableStringify(req.body ?? {}));
    const scope = { key, actorScope, endpoint };
    const inserted = await insertIdempotencyPlaceholder(pool, { ...scope, requestHash });
    const existing = inserted ?? (await findIdempotency(pool, scope));
    if (!existing) throw new AppError(500, 'INTERNAL_ERROR', 'Could not store the idempotency key');
    if (existing.requestHash !== requestHash) {
      throw new AppError(422, 'IDEMPOTENCY_KEY_CONFLICT', 'This Idempotency-Key was already used with a different request');
    }
    if (existing.statusCode !== 0) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(existing.statusCode).json(existing.responseBody);
      return;
    }
    if (!inserted) {
      throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is already running');
    }

    const originalJson = res.json.bind(res);
    let sent = false;
    res.json = ((body?: unknown) => {
      if (sent) return originalJson(body);
      sent = true;
      const statusCode = res.statusCode && res.statusCode >= 100 ? res.statusCode : 200;
      void (async () => {
        try {
          if (statusCode >= 500) await deleteIdempotency(pool, scope);
          else await completeIdempotency(pool, { ...scope, statusCode, responseBody: body });
        } catch (error) {
          console.error('Failed to persist idempotency response', error);
        }
        originalJson(body);
      })();
      return res;
    }) as Response['json'];
    next();
  } catch (error) {
    next(error);
  }
}
