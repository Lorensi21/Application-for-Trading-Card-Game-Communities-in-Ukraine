import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { passwordVersion, sha256 } from '../utils/hash';
import { MailNotConfiguredError, MailSuppressedError, sendPasswordReset, sendWelcome } from './mailService';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { pool } from '../config/db';
import { asRegisteredUser, Portfolio, PortfolioItem, User } from '../domain/models';
import type { UserRecord } from '../domain/types';
import { insertPortfolio, listPortfolioItems } from '../repositories/portfolioRepository';
import {
  findUserByEmail,
  findUserById,
  findUserByName,
  insertUser,
  publicUser,
  updateUserEmail,
} from '../repositories/userRepository';
import { AppError } from '../utils/errors';
import { withTransaction } from '../utils/transaction';

const BCRYPT_ROUNDS = 12;
const DUMMY_HASH = bcrypt.hashSync('koloda-timing-equaliser', BCRYPT_ROUNDS);

function sign(user: UserRecord): string {
  return jwt.sign({ sub: user.id, pwv: passwordVersion(user.passwordHash) }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '7d' });
}

async function portfolioSummary(userId: string) {
  const portfolio = await listPortfolioItems(pool, userId);
  if (!portfolio) return null;
  const valued = portfolio.items.map((item) => ({
    id: item.id,
    value: PortfolioItem.valuation(item.latestPriceUAH, item.condition, item.isGraded),
  }));
  const model = new Portfolio(valued);
  return {
    id: portfolio.portfolioId,
    totalPortfolioValue: model.totalPortfolioValue,
    itemCount: model.itemCount,
  };
}

export async function register(input: { email: string; password: string; userName: string }) {
  const emailTaken = await findUserByEmail(pool, input.email);
  if (emailTaken) throw new AppError(409, 'EMAIL_TAKEN', 'An account with that email already exists');
  const nameTaken = await findUserByName(pool, input.userName);
  if (nameTaken) throw new AppError(409, 'USERNAME_TAKEN', 'That username is already taken');
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  try {
    const user = await withTransaction(async (client) => {
      const created = await insertUser(client, {
        email: input.email,
        passwordHash,
        userName: input.userName,
        roleType: 'RegisteredUser',
        adminLevel: null,
      });
      asRegisteredUser(created).createPortfolio();
      await insertPortfolio(client, created.id);
      return created;
    });
    void sendWelcome(user.email, input.userName).catch((error) => console.error('Could not send the welcome email', error));
    return { token: sign(user), user: { ...publicUser(user), portfolio: await portfolioSummary(user.id) } };
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
      throw new AppError(409, 'CONFLICT', 'That email or username is already registered');
    }
    throw error;
  }
}

export async function login(input: { email: string; password: string }) {
  const record = await findUserByEmail(pool, input.email);
  // Compare against a dummy hash for unknown emails so response time does not reveal which accounts exist.
  const matches = record ? await new User(record).authenticate(input.password) : (await bcrypt.compare(input.password, DUMMY_HASH), false);
  if (!record || !matches) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  if (record.isBanned) throw new AppError(403, 'BANNED', 'This account is banned');
  return { token: sign(record), user: { ...publicUser(record), portfolio: await portfolioSummary(record.id) } };
}

/** Changing the email moves where reset links go, so it needs the current password, not just a (possibly stolen) token. */
export async function updateProfile(user: UserRecord, email: string, currentPassword: string) {
  const model = new User(user);
  if (!(await model.authenticate(currentPassword))) {
    throw new AppError(403, 'WRONG_PASSWORD', 'Your current password is incorrect, so the email was not changed');
  }
  model.updateProfile(email);
  const taken = await findUserByEmail(pool, model.email);
  if (taken && taken.id !== user.id) throw new AppError(409, 'EMAIL_TAKEN', 'An account with that email already exists');
  const updated = await updateUserEmail(pool, user.id, model.email);
  if (!updated) throw new AppError(404, 'NOT_FOUND', 'Account not found');
  return { ...publicUser(updated), portfolio: await portfolioSummary(updated.id) };
}

export async function currentProfile(user: UserRecord) {
  const record = (await findUserById(pool, user.id)) ?? user;
  return { ...publicUser(record), portfolio: record.roleType === 'RegisteredUser' ? await portfolioSummary(record.id) : null };
}

const RESET_MINUTES = 30;
const RESET_COOLDOWN_SECONDS = 60;

/**
 * Says plainly when an email has no account (registration already reveals that) and sends at most one link per
 * account per minute. The users row lock makes two quick clicks queue instead of both passing the cooldown check.
 */
export async function forgotPassword(email: string): Promise<void> {
  const user = await findUserByEmail(pool, email);
  if (!user) throw new AppError(404, 'NO_ACCOUNT', 'No KOLODA account uses this email. Check the spelling or create an account.');
  if (user.isBanned) throw new AppError(403, 'BANNED', 'This account is banned');
  const token = randomBytes(32).toString('hex');
  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const { rows } = await client.query<{ wait: number | null }>(
      `SELECT CEIL($2 - EXTRACT(EPOCH FROM NOW() - MAX(created_at)))::int AS wait FROM password_resets WHERE user_id = $1`,
      [user.id, RESET_COOLDOWN_SECONDS],
    );
    const wait = rows[0]?.wait ?? 0;
    if (wait > 0) {
      throw new AppError(429, 'RESET_COOLDOWN', `Wait ${wait} seconds before asking for another link.`, { retryAfterSeconds: wait });
    }
    await client.query('DELETE FROM password_resets WHERE user_id = $1', [user.id]);
    await client.query(
      `INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + make_interval(mins => $3))`,
      [sha256(token), user.id, RESET_MINUTES],
    );
  });
  try {
    await sendPasswordReset(user.email, `${env.CLIENT_URL}/reset-password?token=${token}`);
  } catch (error) {
    console.error('Could not send the reset email', error);
    // Drop the unsent link so the cooldown does not block an immediate retry.
    await pool.query('DELETE FROM password_resets WHERE token_hash = $1', [sha256(token)]);
    if (error instanceof MailSuppressedError) {
      throw new AppError(422, 'EMAIL_DOMAIN_BLOCKED', `This is a demo account: email to @${error.domain} is switched off, so no reset link was sent.`);
    }
    if (error instanceof MailNotConfiguredError) {
      throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'Password reset emails are not set up on this server yet. Contact the site administrator.');
    }
    throw new AppError(502, 'EMAIL_FAILED', 'We could not send the email right now. Try again in a few minutes.');
  }
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  await withTransaction(async (client) => {
    const { rows } = await client.query<{ user_id: string }>(
      `SELECT user_id FROM password_resets
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`,
      [sha256(token)],
    );
    if (!rows[0]) throw new AppError(400, 'INVALID_RESET_TOKEN', 'This reset link is invalid or has expired. Ask for a new one.');
    await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [rows[0].user_id, passwordHash]);
    await client.query('DELETE FROM password_resets WHERE user_id = $1', [rows[0].user_id]);
  });
}
