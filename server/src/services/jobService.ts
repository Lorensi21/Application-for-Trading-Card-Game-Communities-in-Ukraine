import { pool } from '../config/db';
import { claimNextJob, completeJob, failJob, findActiveJob, insertJob } from '../repositories/jobRepository';
import { syncCuratedCatalog } from './catalogSyncService';
import { relabelSyntheticHistory } from './priceHistoryMaintenance';

const RELABEL_JOB = 'relabel_synthetic_history';
/** Jobs that are safe to run again from the start, so a restart puts them back in the queue instead of failing them. */
export const RESUMABLE_JOBS = [RELABEL_JOB];
/** Every job type `dispatch` handles; the worker claims only these. */
export const KNOWN_JOBS = ['catalog_sync', RELABEL_JOB];

/** Queued by the worker's nightly schedule; there is no manual trigger. */
export async function enqueueCatalogSync() {
  const existing = await findActiveJob(pool, 'catalog_sync');
  if (existing) return existing;
  return insertJob(pool, { jobType: 'catalog_sync', payload: {}, createdBy: null });
}

export async function runNextJob(): Promise<boolean> {
  const job = await claimNextJob(pool, KNOWN_JOBS);
  if (!job) return false;
  try {
    const result = await dispatch(job.jobType, job.payload);
    await completeJob(pool, job.id, result);
    console.log(`Job ${job.jobType} ${job.id} completed`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Job failed';
    console.error(`Job ${job.id} failed: ${message}`);
    await failJob(pool, job.id, message);
  }
  return true;
}

async function dispatch(jobType: string, payload: Record<string, unknown>) {
  if (jobType === 'catalog_sync') return syncCuratedCatalog();
  if (jobType === RELABEL_JOB) return relabelSyntheticHistory(String(payload.before ?? ''));
  throw new Error(`Unknown job type ${jobType}`);
}
