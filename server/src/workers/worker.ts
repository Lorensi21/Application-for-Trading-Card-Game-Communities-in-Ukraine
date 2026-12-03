import cron from 'node-cron';
import { pool } from '../config/db';
import { failInterruptedJobs, insertAuditAlertsForStaleEscrow, purgeExpiredRows, requeueUnknownTypeFailures } from '../repositories/jobRepository';
import { DISPATCH_DEADLINE_HOURS, refundUndispatchedOrders } from '../services/escrowService';
import { purgeOrphanUploads } from '../services/uploadService';
import { enqueueCatalogSync, KNOWN_JOBS, RESUMABLE_JOBS, runNextJob } from '../services/jobService';

/** Longer than Azure's container hand-over during a deploy (about 20 s in practice). */
const HANDOVER_DELAY_MS = 2 * 60_000;

let ticking = false;
let timer: NodeJS.Timeout | null = null;
const tasks: { stop: () => unknown }[] = [];

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await runNextJob();
  } catch (error) {
    console.error('Background worker tick failed', error);
  } finally {
    ticking = false;
  }
}

async function watchdog() {
  const refunded = await refundUndispatchedOrders({ olderThanHours: DISPATCH_DEADLINE_HOURS });
  if (refunded > 0) console.warn(`Escrow watchdog refunded ${refunded} order(s) the seller never dispatched`);
  const count = await insertAuditAlertsForStaleEscrow(pool);
  if (count > 0) console.warn(`Escrow watchdog recorded ${count} stale shipment alert(s)`);
  await purgeExpiredRows(pool);
}

export async function startWorker() {
  const interrupted = await failInterruptedJobs(pool, RESUMABLE_JOBS);
  if (interrupted.failed > 0) console.warn(`Marked ${interrupted.failed} interrupted background job(s) as failed`);
  if (interrupted.requeued > 0) console.warn(`Queued ${interrupted.requeued} interrupted resumable job(s) again`);

  // Azure keeps the outgoing container alive for a short while after this one starts; wait until it is gone, then take back
  // any job it failed because its older build did not know the type.
  const handover = setTimeout(() => {
    requeueUnknownTypeFailures(pool, KNOWN_JOBS)
      .then((count) => {
        if (count > 0) console.warn(`Queued ${count} job(s) again that an older build had failed as unknown`);
      })
      .catch((error) => console.error('Could not requeue jobs failed by an older build', error));
  }, HANDOVER_DELAY_MS);
  handover.unref();

  timer = setInterval(() => {
    void tick();
  }, 2000);
  timer.unref();

  tasks.push(
    cron.schedule('*/15 * * * *', () => {
      watchdog().catch((error) => console.error('Escrow watchdog failed', error));
    }),
    cron.schedule('15 4 * * *', () => {
      enqueueCatalogSync().catch((error) => console.error('Failed to queue the daily catalog sync', error));
    }),
    cron.schedule('45 3 * * *', () => {
      purgeOrphanUploads()
        .then((removed) => {
          if (removed > 0) console.log(`Deleted ${removed} uploaded photo(s) that nothing used`);
        })
        .catch((error) => console.error('Orphan upload cleanup failed', error));
    }),
  );

  void watchdog().catch((error) => console.error('Escrow watchdog failed', error));
}

/** Stops claiming new jobs and the scheduled tasks; called on shutdown. A job already running finishes or is requeued. */
export function stopWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
  for (const task of tasks.splice(0)) task.stop();
}
