import fs from 'fs';
import path from 'path';
import { pool } from '../config/db';

/** Arbitrary constant key for pg_advisory_lock: only one process applies migrations at a time. */
const MIGRATION_LOCK_KEY = 7_207_405;

/**
 * Applies pending SQL migrations in file order, each in its own transaction. During a deploy two containers can start at
 * once; the advisory lock makes the second wait and then see the first one's migrations as applied.
 */
export async function migrate(): Promise<void> {
  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await applyPending();
  } finally {
    await lock.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => undefined);
    lock.release();
  }
}

async function applyPending(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // `tsc` does not copy .sql files into dist/, so the compiled server reads them from src/.
  const directory = [path.resolve(__dirname, 'migrations'), path.resolve(__dirname, '../../src/db/migrations')].find((dir) =>
    fs.existsSync(dir),
  );
  if (!directory) throw new Error('Could not find the SQL migrations folder (server/src/db/migrations)');
  const files = fs.readdirSync(directory).filter((file) => file.endsWith('.sql')).sort();
  const applied = new Set(
    (await pool.query<{ filename: string }>('SELECT filename FROM schema_migrations')).rows.map((row) => row.filename),
  );
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`Migration already applied: ${file}`);
      continue;
    }
    const sql = fs.readFileSync(path.join(directory, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING', [file]);
      await client.query('COMMIT');
      console.log(`Applied migration ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

if (require.main === module) {
  migrate()
    .then(() => pool.end())
    .catch(async (error) => {
      console.error(error);
      await pool.end();
      process.exit(1);
    });
}
