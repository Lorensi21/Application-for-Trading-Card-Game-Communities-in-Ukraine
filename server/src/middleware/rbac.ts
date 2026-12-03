import type { NextFunction, Request, Response } from 'express';
import type { AdminLevel } from '../domain/types';
import { AppError } from '../utils/errors';

export function requireRegisteredUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.authUser) return next(new AppError(401, 'UNAUTHORIZED', 'Sign in required'));
  if (req.authUser.roleType !== 'RegisteredUser') {
    return next(new AppError(403, 'FORBIDDEN', 'A collector account is required'));
  }
  next();
}

export function requireAdminLevel(levels: AdminLevel[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.authUser) return next(new AppError(401, 'UNAUTHORIZED', 'Sign in required'));
    if (req.authUser.roleType !== 'Admin' || !req.authUser.adminLevel) {
      return next(new AppError(403, 'FORBIDDEN', 'An administrator account is required'));
    }
    if (!levels.includes(req.authUser.adminLevel)) {
      return next(new AppError(403, 'FORBIDDEN', 'Your admin level cannot perform this action'));
    }
    next();
  };
}
