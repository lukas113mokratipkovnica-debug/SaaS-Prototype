import pg from 'pg';

/**
 * Database access for SaaS Prototype (ADR-0004, ADR-0013).
 *
 * Every query runs inside `withContext`: one transaction whose tenant context is set with
 * transaction-local `set_config(..., true)`. Every context key is set on every transaction
 * (unset keys to ''), so nothing can leak in from an earlier transaction or a session-level SET
 * on a pooled connection. RLS policies treat '' as NULL, which denies.
 *
 * Context values come from server-side lookups (verified session, membership row, event row),
 * never directly from a request.
 */

export interface DbContext {
  tenantId?: string;
  workspaceId?: string;
  userId?: string;
  /** SHA-256 (hex) of a session token being resolved. */
  sessionTokenHash?: string;
  /** SHA-256 (hex) of an invitation token being accepted. */
  invitationTokenHash?: string;
  /** Verified OIDC issuer and subject during login. */
  authIssuer?: string;
  authSubject?: string;
}

const SETTINGS = {
  tenantId: 'app.tenant_id',
  workspaceId: 'app.workspace_id',
  userId: 'app.user_id',
  sessionTokenHash: 'app.session_token_hash',
  invitationTokenHash: 'app.invitation_token_hash',
  authIssuer: 'app.auth_issuer',
  authSubject: 'app.auth_subject',
} as const satisfies Record<keyof DbContext, string>;
const KEYS = Object.keys(SETTINGS) as (keyof DbContext)[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const VALIDATORS: Record<keyof DbContext, (v: string) => boolean> = {
  tenantId: (v) => UUID.test(v),
  workspaceId: (v) => UUID.test(v),
  userId: (v) => UUID.test(v),
  sessionTokenHash: (v) => SHA256_HEX.test(v),
  invitationTokenHash: (v) => SHA256_HEX.test(v),
  authIssuer: (v) => v.length > 0 && v.length <= 500,
  authSubject: (v) => v.length > 0 && v.length <= 255,
};

export class InvalidContextError extends Error {
  constructor(key: string) {
    super(`Invalid database context value for ${key}`);
    this.name = 'InvalidContextError';
  }
}

function validate(ctx: DbContext): void {
  for (const key of KEYS) {
    const value = ctx[key];
    if (value !== undefined && !VALIDATORS[key](value)) throw new InvalidContextError(key);
  }
}

export interface Tx {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
  /**
   * Narrow or extend the context inside the transaction once the server has derived a value
   * from data it already read in this transaction (for example the user of a session).
   */
  setContext(ctx: DbContext): Promise<void>;
  /** Replace the whole context (keys not given are cleared), for example to undo a widening. */
  resetContext(ctx: DbContext): Promise<void>;
  readonly context: Readonly<DbContext>;
}

export interface PoolOptions {
  max?: number;
  applicationName?: string;
  /** Server-side statement timeout in milliseconds (default 10 s). */
  statementTimeoutMs?: number;
  /** Abort transactions idle longer than this (default 15 s). */
  idleInTransactionTimeoutMs?: number;
}

/** Create a pool. The URL must already be validated by @saas/config. */
export function createPool(connectionString: string, options: PoolOptions = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'saas',
    statement_timeout: options.statementTimeoutMs ?? 10_000,
    idle_in_transaction_session_timeout: options.idleInTransactionTimeoutMs ?? 15_000,
    connectionTimeoutMillis: 5_000,
  });
  // An idle client error must not crash the process; the client is discarded by pg.
  pool.on('error', () => undefined);
  // A client is handed out synchronously while pg parses its startup reply; a backend error in the
  // same packet would be emitted before withContext attaches its own listener (review A-1). A
  // permanent listener closes that gap; withContext still tracks the loss itself.
  pool.on('connect', (client) => client.on('error', () => undefined));
  return pool;
}

async function applyContext(client: pg.PoolClient, ctx: DbContext): Promise<void> {
  const keys = KEYS;
  const sql = `SELECT ${keys.map((_, i) => `set_config($${2 * i + 1}, $${2 * i + 2}, true)`).join(', ')}`;
  const values = keys.flatMap((key) => [SETTINGS[key], ctx[key] ?? '']);
  await client.query(sql, values);
}

export interface TransactionOptions {
  readOnly?: boolean;
  isolation?: 'read committed' | 'repeatable read' | 'serializable';
}

/** Run `fn` in one transaction with the given context. Commits on success, rolls back on error. */
export async function withContext<T>(
  pool: pg.Pool,
  ctx: DbContext,
  fn: (tx: Tx) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  validate(ctx);
  const client = await pool.connect();
  // While checked out, a client has no pool 'error' listener: a lost connection (failover,
  // restart, idle-in-transaction timeout, admin kill) would emit 'error' unhandled and crash
  // the process. Absorb it here; the pending or next query rejects, and the client is destroyed.
  let lost: Error | undefined;
  const onError = (error: Error): void => {
    lost = error;
  };
  client.on('error', onError);
  let broken = false;
  try {
    const mode = [
      `ISOLATION LEVEL ${(options.isolation ?? 'read committed').toUpperCase()}`,
      options.readOnly ? 'READ ONLY' : 'READ WRITE',
    ].join(' ');
    await client.query(`BEGIN ${mode}`);
    let current: DbContext = { ...ctx };
    await applyContext(client, current);
    const tx: Tx = {
      query: (text, values) => client.query(text, values),
      async setContext(next) {
        validate(next);
        current = { ...current, ...next };
        await applyContext(client, current);
      },
      async resetContext(next) {
        validate(next);
        current = { ...next };
        await applyContext(client, current);
      },
      get context() {
        return current;
      },
    };
    const result = await fn(tx);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw error;
  } finally {
    client.off('error', onError);
    // A connection that was lost, or whose rollback failed, is destroyed instead of returned to the pool.
    client.release(lost ?? broken);
  }
}

/** PostgreSQL error code of a driver error, if any. */
export function pgErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return undefined;
}

/** Name of the violated constraint of a driver error, if any. */
export function pgConstraint(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'constraint' in error && typeof error.constraint === 'string') {
    return error.constraint;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';
export const PG_CHECK_VIOLATION = '23514';
export const PG_INSUFFICIENT_PRIVILEGE = '42501';
export const PG_SERIALIZATION_FAILURE = '40001';

export type { Pool } from 'pg';
