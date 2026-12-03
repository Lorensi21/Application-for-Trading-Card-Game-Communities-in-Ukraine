import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { pool } from '../config/db';
import { findUserById } from '../repositories/userRepository';
import { AppError } from '../utils/errors';
import { passwordVersion } from '../utils/hash';

function readToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  if (!header.startsWith('Bearer ')) throw new AppError(401, 'UNAUTHORIZED', 'Sign in required');
  return header.slice('Bearer '.length).trim();
}

async function attachUser(req: Request, token: string) {
  let subject = '';
  let version = '';
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof decoded === 'string' || !decoded.sub) throw new Error('Invalid token');
    subject = decoded.sub;
    version = typeof decoded.pwv === 'string' ? decoded.pwv : '';
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Sign in required');
  }
  const user = await findUserById(pool, subject);
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Sign in required');
  // Issued before the last password change (or before tokens carried the fingerprint): that session is over.
  if (version !== passwordVersion(user.passwordHash)) {
    throw new AppError(401, 'SESSION_EXPIRED', 'Your session has ended. Sign in again.');
  }
  if (user.isBanned) throw new AppError(403, 'BANNED', 'This account is banned');
  req.authUser = user;
}

export async function authenticateOptional(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = readToken(req);
    if (token) await attachUser(req, token);
    next();
  } catch (error) {
    next(error);
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = readToken(req);
    if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Sign in required');
    await attachUser(req, token);
    next();
  } catch (error) {
    next(error);
  }
}
