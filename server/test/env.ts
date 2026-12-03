/**
 * Fixes the environment the server reads at start-up. The npm test scripts preload this file (`--import`), so it runs
 * before any test file and before src/config/env.ts parses process.env. dotenv never overrides a variable that is already
 * set (even to an empty string), so the real keys in server/.env cannot leak into a test run.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const databaseUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://koloda:koloda@localhost:5432/koloda_test';

/** True for a local database whose name ends in _test: the only kind the API tests may empty. */
export function isTestDatabase(url: string): boolean {
  const target = new URL(url);
  const name = target.pathname.replace(/^\//, '');
  return name.endsWith('_test') && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(target.hostname);
}

if (!isTestDatabase(databaseUrl)) {
  throw new Error(
    'The API tests delete all data in their database, so TEST_DATABASE_URL must point at a local database whose name ' +
      `ends in "_test". Got ${new URL(databaseUrl).pathname.slice(1)} on ${new URL(databaseUrl).hostname}.`,
  );
}

// Set once per process, even if this file is loaded both by --import and by a test file.
if (process.env.KOLODA_TEST_ENV !== '1') {
  // Every variable the server reads is set here, so nothing at all is taken from server/.env.
  Object.assign(process.env, {
    KOLODA_TEST_ENV: '1',
    PORT: '4999',
    DATABASE_URL: databaseUrl,
    JWT_SECRET: 'test-only-jwt-secret-0123456789',
    WEBHOOK_SECRET: 'test-only-webhook-secret',
    CLIENT_URL: 'http://localhost:5173',
    TRUST_PROXY: '0',
    UPLOADS_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'koloda-test-uploads-')),
    // Empty on purpose: a test run must never send a real email or spend the Gemini quota.
    SMTP_URL: '',
    GEMINI_API_KEY: '',
    GEMINI_API_KEYS: '',
    GEMINI_MODEL: 'gemini-test',
    GEMINI_FALLBACK_MODEL: 'gemini-test',
    MAIL_BLOCKED_DOMAINS: 'koloda.ua',
    // Any non-empty value: the Nova Poshta API itself is replaced by a fake in helpers.ts.
    NOVA_POSHTA_API_KEY: 'test-only-nova-poshta-key',
    MAIL_FROM: 'KOLODA <no-reply@koloda.test>',
  });
}
