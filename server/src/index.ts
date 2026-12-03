import './config/env';
import { app } from './app';
import { env } from './config/env';
import { pool } from './config/db';
import { migrate } from './db/migrate';
import { startWorker, stopWorker } from './workers/worker';

/** Longest a shutdown waits for open requests before exiting anyway. */
const SHUTDOWN_GRACE_MS = 10_000;

async function main() {
  await migrate();
  await startWorker();
  const server = app.listen(env.PORT, () => {
    console.log(`KOLODA API listening on http://localhost:${env.PORT}`);
  });

  // Azure sends SIGTERM before replacing the container: stop taking work, let open requests finish, close the pool.
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received: finishing open requests, then exiting`);
    stopWorker();
    setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
