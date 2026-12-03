import { env } from '../config/env';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres', 'koloda-postgres']);

/**
 * Demo scripts write accounts whose passwords are published in the README. Running one against a hosted database (such as
 * the live Azure one) would hand out admin access, so they stop unless the database is local or the caller opts in.
 */
export function assertLocalDatabase(script: string): void {
  let host = '';
  try {
    host = new URL(env.DATABASE_URL).hostname;
  } catch {
    host = '';
  }
  if (LOCAL_HOSTS.has(host) || process.env.ALLOW_DEMO_SEED === 'true') return;
  console.error(
    `${script} writes demo accounts with the public passwords from the README, so it only runs against a local database. ` +
      `DATABASE_URL points at "${host || 'an unrecognised host'}". If this really is a throwaway database, re-run with ALLOW_DEMO_SEED=true.`,
  );
  process.exit(1);
}
