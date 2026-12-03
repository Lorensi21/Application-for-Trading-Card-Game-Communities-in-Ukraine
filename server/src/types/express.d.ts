import type { Request } from 'express';
import type { UserRecord } from '../domain/types';

declare module 'express-serve-static-core' {
  interface Request {
    authUser?: UserRecord;
    webhookTrusted?: boolean;
  }
}

export type AuthedRequest = Request & { authUser: UserRecord };
