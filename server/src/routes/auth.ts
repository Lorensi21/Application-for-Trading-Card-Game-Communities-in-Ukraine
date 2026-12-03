import { Router } from 'express';
import * as http from '../controllers';
import { authLimiter, resetLimiter } from '../middleware/rateLimiter';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { forgotPasswordSchema, resetPasswordSchema, loginSchema, profileSchema, registerSchema } from '../schemas';

export const authRouter = Router();

authRouter.post('/register', authLimiter, validate({ body: registerSchema }), http.register);
authRouter.post('/login', authLimiter, validate({ body: loginSchema }), http.login);
authRouter.get('/me', requireAuth, validate(), http.me);
authRouter.patch('/profile', requireAuth, authLimiter, validate({ body: profileSchema }), http.updateProfile);
authRouter.post('/forgot-password', resetLimiter, validate({ body: forgotPasswordSchema }), http.forgotPassword);
authRouter.post('/reset-password', resetLimiter, validate({ body: resetPasswordSchema }), http.resetPassword);
