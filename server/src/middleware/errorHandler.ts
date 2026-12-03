import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { localize, localizeIssue, requestLang } from '../i18n';
import { AppError } from '../utils/errors';

type PgError = { code?: string };
type BodyParserError = { type?: string; status?: number };

function isPgError(error: unknown): error is PgError {
  return typeof error === 'object' && error !== null && 'code' in error;
}

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;
  const lang = requestLang(req);
  const fail = (status: number, message: string, code: string, details?: unknown) =>
    res.status(status).json({
      success: false,
      message: localize(message, lang),
      error: { code, ...(details === undefined ? {} : { details }) },
    });

  if (error instanceof ZodError) {
    fail(
      422,
      'Check the highlighted fields and try again',
      'VALIDATION_ERROR',
      error.issues.map((issue) => ({ path: issue.path.join('.'), message: localizeIssue(issue, lang) })),
    );
    return;
  }

  if (error instanceof AppError) {
    fail(error.status, error.message, error.code, error.details);
    return;
  }

  if (error instanceof Error && error.name === 'MulterError') {
    const code = 'code' in error ? String((error as { code?: string }).code) : '';
    if (code === 'LIMIT_FILE_SIZE') fail(413, 'Images must be 5 MB or smaller', 'PAYLOAD_TOO_LARGE');
    else fail(422, 'The upload was rejected', 'INVALID_FILE');
    return;
  }

  const parserError = error as BodyParserError;
  if (parserError?.type === 'entity.parse.failed') {
    fail(400, 'The request body is not valid JSON', 'INVALID_JSON');
    return;
  }
  if (parserError?.type === 'entity.too.large') {
    fail(413, 'The request body is too large', 'PAYLOAD_TOO_LARGE');
    return;
  }

  // http-errors from Express internals (e.g. express.static on a missing upload) carry their own 4xx status.
  const httpStatus = (error as { status?: unknown } | null)?.status;
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500) {
    const notFound = httpStatus === 404;
    fail(
      httpStatus,
      notFound ? 'That file does not exist. It may have been removed.' : 'The request was rejected',
      notFound ? 'NOT_FOUND' : 'BAD_REQUEST',
    );
    return;
  }

  if (isPgError(error)) {
    const pg: Record<string, { status: number; code: string; message: string }> = {
      '23505': { status: 409, code: 'CONFLICT', message: 'That record already exists' },
      '23503': { status: 409, code: 'CONFLICT', message: 'That record is still referenced elsewhere or points to something missing' },
      '23514': { status: 422, code: 'VALIDATION_ERROR', message: 'A value is outside the allowed range' },
      '22P02': { status: 422, code: 'VALIDATION_ERROR', message: 'A value has the wrong format' },
      '40001': { status: 409, code: 'CONFLICT', message: 'The record changed at the same time. Try again.' },
      '40P01': { status: 409, code: 'CONFLICT', message: 'The record changed at the same time. Try again.' },
    };
    const known = error.code ? pg[error.code] : undefined;
    if (known) {
      fail(known.status, known.message, known.code);
      return;
    }
  }

  console.error(error);
  fail(500, 'Something went wrong on the server', 'INTERNAL_ERROR');
}
