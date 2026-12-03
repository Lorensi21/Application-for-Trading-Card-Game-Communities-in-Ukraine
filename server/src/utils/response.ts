import type { Response } from 'express';
import { localize, requestLang } from '../i18n';

export type PageMeta = { page: number; limit: number; total: number };

export function sendOk(
  res: Response,
  data: unknown,
  message = 'OK',
  status = 200,
  meta?: PageMeta,
): Response {
  return res.status(status).json({
    success: true,
    message: localize(message, requestLang(res.req)),
    data,
    ...(meta ? { meta } : {}),
  });
}
