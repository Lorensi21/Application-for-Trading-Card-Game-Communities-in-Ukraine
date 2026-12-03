import type { Db } from '../utils/transaction';

export type IdempotencyRow = {
  requestHash: string;
  statusCode: number;
  responseBody: unknown;
};

export async function insertIdempotencyPlaceholder(
  db: Db,
  input: { key: string; actorScope: string; endpoint: string; requestHash: string },
): Promise<IdempotencyRow | null> {
  const { rows } = await db.query<{ request_hash: string; status_code: number; response_body: unknown }>(
    `INSERT INTO idempotency_keys (idempotency_key, actor_scope, endpoint, request_hash, status_code, response_body)
     VALUES ($1, $2, $3, $4, 0, 'null'::jsonb)
     ON CONFLICT (actor_scope, endpoint, idempotency_key) DO NOTHING
     RETURNING request_hash, status_code, response_body`,
    [input.key, input.actorScope, input.endpoint, input.requestHash],
  );
  if (!rows[0]) return null;
  return {
    requestHash: rows[0].request_hash,
    statusCode: rows[0].status_code,
    responseBody: rows[0].response_body,
  };
}

export async function findIdempotency(
  db: Db,
  input: { key: string; actorScope: string; endpoint: string },
): Promise<IdempotencyRow | null> {
  const { rows } = await db.query<{ request_hash: string; status_code: number; response_body: unknown }>(
    `SELECT request_hash, status_code, response_body
     FROM idempotency_keys
     WHERE idempotency_key = $1 AND actor_scope = $2 AND endpoint = $3`,
    [input.key, input.actorScope, input.endpoint],
  );
  if (!rows[0]) return null;
  return {
    requestHash: rows[0].request_hash,
    statusCode: rows[0].status_code,
    responseBody: rows[0].response_body,
  };
}

export async function completeIdempotency(
  db: Db,
  input: { key: string; actorScope: string; endpoint: string; statusCode: number; responseBody: unknown },
): Promise<void> {
  await db.query(
    `UPDATE idempotency_keys
     SET status_code = $4, response_body = $5::jsonb
     WHERE idempotency_key = $1 AND actor_scope = $2 AND endpoint = $3`,
    [input.key, input.actorScope, input.endpoint, input.statusCode, JSON.stringify(input.responseBody ?? null)],
  );
}

export async function deleteIdempotency(
  db: Db,
  input: { key: string; actorScope: string; endpoint: string },
): Promise<void> {
  await db.query(
    `DELETE FROM idempotency_keys WHERE idempotency_key = $1 AND actor_scope = $2 AND endpoint = $3`,
    [input.key, input.actorScope, input.endpoint],
  );
}
