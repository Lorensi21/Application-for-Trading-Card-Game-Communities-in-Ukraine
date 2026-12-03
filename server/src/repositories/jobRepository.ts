import { asNum, iso } from '../utils/money';
import type { Db } from '../utils/transaction';

export type JobRecord = {
  id: string;
  jobType: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  payload: Record<string, unknown>;
  result: unknown;
  error: string | null;
  createdBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

type JobRow = {
  id: string;
  job_type: string;
  status: JobRecord['status'];
  payload: Record<string, unknown>;
  result: unknown;
  error: string | null;
  created_by: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

function mapJob(row: JobRow): JobRecord {
  return {
    id: row.id,
    jobType: row.job_type,
    status: row.status,
    payload: row.payload ?? {},
    result: row.result,
    error: row.error,
    createdBy: row.created_by,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
  };
}

export async function insertJob(
  db: Db,
  input: { jobType: string; payload: Record<string, unknown>; createdBy: string | null },
): Promise<JobRecord> {
  const { rows } = await db.query<JobRow>(
    `INSERT INTO background_jobs (job_type, payload, created_by)
     VALUES ($1, $2::jsonb, $3)
     RETURNING id, job_type, status, payload, result, error, created_by, created_at, started_at, finished_at`,
    [input.jobType, JSON.stringify(input.payload), input.createdBy],
  );
  return mapJob(rows[0]);
}

export async function findActiveJob(db: Db, jobType: string): Promise<JobRecord | null> {
  const { rows } = await db.query<JobRow>(
    `SELECT id, job_type, status, payload, result, error, created_by, created_at, started_at, finished_at
     FROM background_jobs
     WHERE job_type = $1 AND status IN ('pending', 'running')
     ORDER BY created_at DESC
     LIMIT 1`,
    [jobType],
  );
  return rows[0] ? mapJob(rows[0]) : null;
}

/**
 * Claims the oldest pending job this build knows how to run. During a deploy the old and new containers briefly share the
 * queue; without the type filter the old one would claim a job type added by the new build and fail it as unknown.
 */
export async function claimNextJob(db: Db, knownTypes: string[]): Promise<JobRecord | null> {
  const { rows } = await db.query<JobRow>(
    `UPDATE background_jobs
     SET status = 'running', started_at = NOW()
     WHERE id = (
       SELECT id FROM background_jobs
       WHERE status = 'pending' AND job_type = ANY ($1::varchar[])
       ORDER BY created_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING id, job_type, status, payload, result, error, created_by, created_at, started_at, finished_at`,
    [knownTypes],
  );
  return rows[0] ? mapJob(rows[0]) : null;
}

export async function completeJob(db: Db, id: string, result: unknown): Promise<void> {
  await db.query(
    `UPDATE background_jobs
     SET status = 'completed', result = $2::jsonb, finished_at = NOW(), error = NULL
     WHERE id = $1`,
    [id, JSON.stringify(result ?? null)],
  );
}

export async function failJob(db: Db, id: string, error: string): Promise<void> {
  await db.query(
    `UPDATE background_jobs SET status = 'failed', error = $2, finished_at = NOW() WHERE id = $1`,
    [id, error.slice(0, 500)],
  );
}

/**
 * A job left 'running' by a crash or restart would block its type forever (findActiveJob keeps returning it).
 * Called once at startup, before this process claims anything.
 */
export async function failInterruptedJobs(db: Db, resumableTypes: string[]): Promise<{ failed: number; requeued: number }> {
  const requeued = await db.query(
    `UPDATE background_jobs SET status = 'pending', started_at = NULL
     WHERE status = 'running' AND job_type = ANY ($1::varchar[])`,
    [resumableTypes],
  );
  const failed = await db.query(
    `UPDATE background_jobs
     SET status = 'failed', error = 'The server restarted while this job was running. Queue it again.', finished_at = NOW()
     WHERE status = 'running'`,
  );
  return { failed: failed.rowCount ?? 0, requeued: requeued.rowCount ?? 0 };
}

/**
 * Jobs that failed only because the build that claimed them did not know their type (an outgoing container during a
 * deploy, before the claim filter existed) go back in the queue once this build, which knows the type, is running.
 */
export async function requeueUnknownTypeFailures(db: Db, knownTypes: string[]): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE background_jobs
     SET status = 'pending', error = NULL, started_at = NULL, finished_at = NULL
     WHERE status = 'failed' AND error LIKE 'Unknown job type %' AND job_type = ANY ($1::varchar[])`,
    [knownTypes],
  );
  return rowCount ?? 0;
}

/**
 * Housekeeping for tables that only grow: abandoned idempotency placeholders and old replays, expired reset tokens, the scan
 * cache, finished background jobs (30 days), audit alerts (180 days) and daily scan counters (30 days).
 */
export async function purgeExpiredRows(db: Db): Promise<void> {
  await db.query(
    `WITH stuck AS (
       DELETE FROM idempotency_keys
       WHERE (status_code = 0 AND created_at < NOW() - INTERVAL '10 minutes')
          OR created_at < NOW() - INTERVAL '7 days'
     ),
     resets AS (
       DELETE FROM password_resets WHERE expires_at < NOW() - INTERVAL '1 day'
     ),
     jobs AS (
       DELETE FROM background_jobs
       WHERE status IN ('completed', 'failed') AND finished_at < NOW() - INTERVAL '30 days'
     ),
     alerts AS (
       DELETE FROM audit_alerts WHERE created_at < NOW() - INTERVAL '180 days'
     ),
     usage AS (
       DELETE FROM scan_usage WHERE usage_day < CURRENT_DATE - 30
     )
     DELETE FROM scan_cache WHERE created_at < NOW() - INTERVAL '2 days'`,
  );
}

export async function insertAuditAlert(db: Db, alertType: string, message: string, payload: Record<string, unknown>): Promise<void> {
  await db.query(`INSERT INTO audit_alerts (alert_type, message, payload) VALUES ($1, $2, $3::jsonb)`, [
    alertType,
    message,
    JSON.stringify(payload),
  ]);
}

export async function insertAuditAlertsForStaleEscrow(db: Db): Promise<number> {
  const { rowCount } = await db.query(
    `INSERT INTO audit_alerts (alert_type, message, payload)
     SELECT
       'STALE_ESCROW',
       'Parcel dispatched 3+ days ago and the buyer has not confirmed delivery',
       jsonb_build_object('transactionId', e.transaction_id, 'trackingNumber', s.tracking_number)
     FROM escrow_transactions e
     JOIN shipments s ON s.transaction_id = e.transaction_id
     WHERE e.escrow_status = 'Funds_Locked'
       -- Undispatched orders are cancelled automatically after 72 hours; only a dispatched parcel the buyer never
       -- confirmed needs a person to look at it.
       AND s.shipping_status = 'On_The_Way'
       AND e.created_at < NOW() - INTERVAL '3 days'
       -- One alert per order: it used to be written again every day, which filled the desk with identical lines.
       AND NOT EXISTS (
         SELECT 1 FROM audit_alerts a
         WHERE a.alert_type = 'STALE_ESCROW'
           AND a.payload->>'transactionId' = e.transaction_id::text
       )`,
  );
  return rowCount ?? 0;
}

/**
 * The newest 50 alerts, with repeats of the same alert for the same order merged (`times` counts them) and the order's
 * card, amount and current state joined in, so the desk can say what each alert is about instead of one generic sentence.
 */
export async function listAuditAlerts(db: Db) {
  const { rows } = await db.query<{
    id: string;
    alert_type: string;
    message: string;
    payload: Record<string, unknown> | null;
    created_at: Date;
    times: string;
    card_name: string | null;
    amount: string | null;
    escrow_status: string | null;
    shipping_status: string | null;
    tracking_number: string | null;
  }>(
    `WITH grouped AS (
       SELECT a.*,
              COUNT(*) OVER w AS times,
              ROW_NUMBER() OVER (w ORDER BY a.created_at DESC) AS rn
       FROM audit_alerts a
       WINDOW w AS (PARTITION BY a.alert_type, COALESCE(a.payload->>'transactionId', a.id::text))
     )
     SELECT g.id, g.alert_type, g.message, g.payload, g.created_at, g.times::text AS times,
            c.card_name, e.amount, e.escrow_status, s.shipping_status,
            COALESCE(s.tracking_number, g.payload->>'trackingNumber') AS tracking_number
     FROM grouped g
     LEFT JOIN escrow_transactions e ON e.transaction_id::text = g.payload->>'transactionId'
     LEFT JOIN shipments s ON s.transaction_id = e.transaction_id
     LEFT JOIN listings l ON l.listing_id = e.listing_id
     LEFT JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
     LEFT JOIN cards c ON c.card_id = COALESCE(pi.card_id, g.payload->>'cardId')
     WHERE g.rn = 1
     ORDER BY g.created_at DESC
     LIMIT 50`,
  );
  return rows.map((row) => ({
    id: row.id,
    alertType: row.alert_type,
    message: row.message,
    payload: row.payload,
    createdAt: iso(row.created_at),
    times: Number(row.times),
    cardName: row.card_name,
    amountUAH: asNum(row.amount),
    escrowStatus: row.escrow_status,
    shippingStatus: row.shipping_status,
    trackingNumber: row.tracking_number,
  }));
}

export async function adminOverview(db: Db) {
  const { rows } = await db.query<{
    collectors: string;
    active_listings: string;
    open_reports: string;
    locked_volume_uah: string;
    commission_earned_uah: string;
    recent_alerts: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE role_type = 'RegisteredUser')::text AS collectors,
       (SELECT COUNT(*) FROM listings WHERE status = 'Active')::text AS active_listings,
       (SELECT COUNT(*) FROM reports WHERE is_resolved = FALSE)::text AS open_reports,
       (SELECT COALESCE(SUM(amount), 0) FROM escrow_transactions WHERE escrow_status = 'Funds_Locked')::text AS locked_volume_uah,
       (SELECT COALESCE(SUM(commission_uah), 0) FROM escrow_transactions WHERE escrow_status = 'Settled')::text AS commission_earned_uah,
       (SELECT COUNT(DISTINCT (alert_type, COALESCE(payload->>'transactionId', id::text)))
        FROM audit_alerts WHERE created_at > NOW() - INTERVAL '7 days')::text AS recent_alerts`,
  );
  const row = rows[0];
  return {
    collectors: Number(row.collectors),
    activeListings: Number(row.active_listings),
    openReports: Number(row.open_reports),
    lockedVolumeUAH: Number(row.locked_volume_uah),
    commissionEarnedUAH: Number(row.commission_earned_uah),
    recentAlerts: Number(row.recent_alerts),
  };
}
