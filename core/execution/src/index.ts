import { createHash } from 'node:crypto';
import type { DbContext, Pool, Tx } from '@saas/db';
import { PG_UNIQUE_VIOLATION, pgConstraint, pgErrorCode, withContext } from '@saas/db';

/**
 * Idempotent command execution (ADR-0014). The business write and its receipt commit in one
 * transaction. A retry with the same key and the same request returns the stored response; the
 * same key with a different request is a conflict. Receipts are per (workspace, actor, key).
 */

export const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const RECEIPT_TTL_HOURS = 24 * 7;

/** JSON with object keys sorted, so equal requests hash equally regardless of key order. */
export function canonicalJson(value: unknown): string {
  // JSON.stringify returns undefined (despite its type) for undefined, functions and symbols.
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function requestHash(operation: string, request: unknown): string {
  return createHash('sha256')
    .update(`${operation}\n${canonicalJson(request)}`)
    .digest('hex');
}

export interface CommandResponse {
  status: number;
  body: unknown;
}

export class IdempotencyConflictError extends Error {
  constructor() {
    super('Idempotency-Key was already used with a different request');
    this.name = 'IdempotencyConflictError';
  }
}

export interface IdempotentCommand {
  context: DbContext & { tenantId: string; workspaceId: string; userId: string };
  idempotencyKey: string;
  operation: string;
  request: unknown;
}

interface ReceiptRow {
  request_hash: string;
  response_status: number;
  response_body: unknown;
}

/**
 * Execute `run` once per idempotency key. `replayed` is true when a stored response is returned.
 * A concurrent duplicate loses the race on the receipt key, its transaction (and business write)
 * rolls back, and it then returns the winner's stored response.
 */
export async function executeIdempotent(
  pool: Pool,
  command: IdempotentCommand,
  run: (tx: Tx) => Promise<CommandResponse>,
): Promise<CommandResponse & { replayed: boolean }> {
  if (!IDEMPOTENCY_KEY.test(command.idempotencyKey)) throw new Error('invalid idempotency key');
  const hash = requestHash(command.operation, command.request);
  const attempt = () =>
    withContext(pool, command.context, async (tx) => {
      const existing = await tx.query<ReceiptRow>(
        `SELECT request_hash, response_status, response_body FROM app.action_receipts
          WHERE workspace_id = $1 AND actor_id = $2 AND idempotency_key = $3`,
        [command.context.workspaceId, command.context.userId, command.idempotencyKey],
      );
      const row = existing.rows[0];
      if (row) {
        if (row.request_hash !== hash) throw new IdempotencyConflictError();
        return { status: row.response_status, body: row.response_body, replayed: true };
      }
      const response = await run(tx);
      await tx.query(
        `INSERT INTO app.action_receipts (tenant_id, workspace_id, actor_id, idempotency_key, operation, request_hash,
           response_status, response_body, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(hours => $9))`,
        [
          command.context.tenantId,
          command.context.workspaceId,
          command.context.userId,
          command.idempotencyKey,
          command.operation,
          hash,
          response.status,
          JSON.stringify(response.body ?? null),
          RECEIPT_TTL_HOURS,
        ],
      );
      return { ...response, replayed: false };
    });
  try {
    return await attempt();
  } catch (error) {
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION && pgConstraint(error) === 'action_receipts_pkey') {
      return attempt();
    }
    throw error;
  }
}
