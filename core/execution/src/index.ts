import { createHash } from 'node:crypto';
import type { DbContext, Pool, Tx } from '@saas/db';
import { PG_UNIQUE_VIOLATION, pgConstraint, pgErrorCode, withContext } from '@saas/db';

/**
 * Idempotent command execution (ADR-0016). The business write and its receipt commit in one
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
  idempotencyKey: string;
  operation: string;
  request: unknown;
}

/**
 * Opens one transaction whose context already names the tenant, workspace and acting user, as
 * resolved by the server (for example `@saas/tenancy` `withWorkspace`), and runs `fn` in it.
 */
export type TransactionScope = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** A scope over `withContext` for callers that already hold a server-derived context. */
export function contextScope(pool: Pool, context: DbContext): TransactionScope {
  return (fn) => withContext(pool, context, fn);
}

export class MissingActorContextError extends Error {
  constructor() {
    super('idempotent commands need tenant, workspace and user in the transaction context');
    this.name = 'MissingActorContextError';
  }
}

interface ReceiptRow {
  request_hash: string;
  response_status: number;
  response_body: unknown;
}

/**
 * Run `run` once per idempotency key inside the caller's transaction. The receipt is keyed by the
 * workspace and user of the transaction context (server-derived), never by caller-supplied ids.
 * Returns the stored response with `replayed: true` for a repeat of the same request, and throws
 * `IdempotencyConflictError` for the same key with a different request.
 */
export async function runIdempotent(
  tx: Tx,
  command: IdempotentCommand,
  run: () => Promise<CommandResponse>,
): Promise<CommandResponse & { replayed: boolean }> {
  if (!IDEMPOTENCY_KEY.test(command.idempotencyKey)) throw new Error('invalid idempotency key');
  const hash = requestHash(command.operation, command.request);
  const { tenantId, workspaceId, userId } = tx.context;
  if (!tenantId || !workspaceId || !userId) throw new MissingActorContextError();
  // Serialize duplicates of one key before looking for the receipt: the second waits until the
  // first commits and then replays its response, instead of colliding with the first's business
  // write (a unique index, a lock) and failing with a domain error. A hash collision between
  // different keys only serializes them. The lock ends with the transaction.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
    `receipt:${workspaceId}:${userId}:${command.idempotencyKey}`,
  ]);
  const existing = await tx.query<ReceiptRow>(
    `SELECT request_hash, response_status, response_body FROM app.action_receipts
      WHERE workspace_id = $1 AND actor_id = $2 AND idempotency_key = $3`,
    [workspaceId, userId, command.idempotencyKey],
  );
  const row = existing.rows[0];
  if (row) {
    if (row.request_hash !== hash) throw new IdempotencyConflictError();
    return { status: row.response_status, body: row.response_body, replayed: true };
  }
  const response = await run();
  await tx.query(
    `INSERT INTO app.action_receipts (tenant_id, workspace_id, actor_id, idempotency_key, operation, request_hash,
       response_status, response_body, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(hours => $9))`,
    [
      tenantId,
      workspaceId,
      userId,
      command.idempotencyKey,
      command.operation,
      hash,
      response.status,
      JSON.stringify(response.body ?? null),
      RECEIPT_TTL_HOURS,
    ],
  );
  return { ...response, replayed: false };
}

/** True when a concurrent duplicate committed the same receipt first. */
export function isReceiptRace(error: unknown): boolean {
  return pgErrorCode(error) === PG_UNIQUE_VIOLATION && pgConstraint(error) === 'action_receipts_pkey';
}

/**
 * Run a whole transaction (`attempt`) that contains `runIdempotent`; if it lost the race on the
 * receipt key, its business write rolled back, so run it once more to return the winner's response.
 */
export async function retryOnReceiptRace<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (isReceiptRace(error)) return attempt();
    throw error;
  }
}

/** `runIdempotent` in its own transaction opened by `scope`, with the race retry. */
export function executeIdempotent(
  scope: TransactionScope,
  command: IdempotentCommand,
  run: (tx: Tx) => Promise<CommandResponse>,
): Promise<CommandResponse & { replayed: boolean }> {
  return retryOnReceiptRace(() => scope((tx) => runIdempotent(tx, command, () => run(tx))));
}
