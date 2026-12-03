import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { z } from 'zod';

type SchemaBag = { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny };

/** Anything a route does not declare must be empty, so stray or smuggled fields are rejected with 422. */
const nothing = z.object({}).strict();

export function validate(schemas: SchemaBag = {}) {
  const body = schemas.body ?? nothing;
  const query = schemas.query ?? nothing;
  const params = schemas.params ?? nothing;
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.body = body.parse(req.body ?? {});
      req.query = query.parse(req.query);
      req.params = params.parse(req.params);
      next();
    } catch (error) {
      next(error);
    }
  };
}
