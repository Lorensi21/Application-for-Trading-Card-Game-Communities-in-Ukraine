import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { localize, requestLang } from '../i18n';

/** Azure's front end forwards the visitor as "ip:port"; drop the port so one visitor keeps one rate-limit key. */
function stripPort(address: string): string {
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(address);
  if (v4) return v4[1];
  const v6 = /^\[([^\]]+)\]:\d+$/.exec(address);
  return v6 ? v6[1] : address;
}

/**
 * One key per visitor (IPv6 grouped to its /56). Every per-IP allowance must use this, not `req.ip`: behind Azure `req.ip`
 * carries the source port, so it changes with each new connection.
 */
export function clientKey(req: Request): string {
  return ipKeyGenerator(stripPort(req.ip ?? '127.0.0.1'));
}

function reject(windowMs: number, message: string) {
  return (req: Request, res: Response) => {
    res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
    res.status(429).json({
      success: false,
      message: localize(message, requestLang(req)),
      error: { code: 'RATE_LIMITED' },
    });
  };
}

export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 250,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  handler: reject(15 * 60 * 1000, 'Too many requests. Try again in a few minutes.'),
});

/** Counts only failed attempts, so a class signing in from one school IP is not locked out by its own successes. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  handler: reject(15 * 60 * 1000, 'Too many sign-in attempts. Try again in 15 minutes.'),
});

/** Reset emails cost real sends, so every request counts here, successful or not. */
export const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  handler: reject(15 * 60 * 1000, 'Too many password reset requests. Try again in 15 minutes.'),
});

/** Burst guard only; the real allowance (20 scans per day per account) lives in scan_usage. */
export const scannerLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.authUser ? `user:${req.authUser.id}` : clientKey(req)),
  handler: reject(60 * 1000, 'Scanning too fast. Wait a minute and try again.'),
});

function actorKey(req: Request): string {
  return req.authUser ? `user:${req.authUser.id}` : clientKey(req);
}

/** Checkout, listing, report, and webhook writes: 30 per 10 minutes per user (or IP for the webhook). */
export const financialLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: actorKey,
  handler: reject(10 * 60 * 1000, 'Too many order actions. Wait a few minutes and try again.'),
});

export const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: actorKey,
  handler: reject(10 * 60 * 1000, 'Too many uploads. Wait a few minutes and try again.'),
});

/** City and branch lookups while filling the checkout form: 120 per 10 minutes per user. */
export const lookupLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: actorKey,
  handler: reject(10 * 60 * 1000, 'Too many lookups. Wait a few minutes and try again.'),
});
