import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import { recordAudit } from '@saas/audit';
import type { Pool, Tx } from '@saas/db';
import { enqueue } from '@saas/events';
import type { TransactionScope } from '@saas/execution';
import { executeIdempotent, IDEMPOTENCY_KEY } from '@saas/execution';
import { withWorkspace } from '@saas/tenancy';
import type { EntitlementGate } from './entitlements.js';
import { conflict, validation } from './errors.js';

/**
 * Everything a module command needs from the platform, passed explicitly (no globals).
 * `actor` is resolved by the server from the verified session and membership (F1 core/tenancy,
 * apps/api); module code never derives it from request data.
 */
export interface ModuleDeps {
  pool: Pool;
  entitlements: EntitlementGate;
  /** Injected for tests; defaults to the system clock. Only used for app-side checks. */
  now?: () => Date;
}

export interface CommandMeta {
  idempotencyKey: string;
  correlationId: string;
}

export function dbContext(actor: WorkspaceActor) {
  return { tenantId: actor.tenantId, workspaceId: actor.workspaceId, userId: actor.userId };
}

/**
 * Open the actor's workspace transaction through F1 `withWorkspace`: the membership (or support
 * grant) is resolved again from the database inside the same transaction, and the tenant and
 * workspace context are set from that row. A role that changed since the caller resolved `actor`
 * fails as `stale_role`, so a revoked or demoted user cannot keep acting on an old decision.
 */
function workspaceScope(deps: ModuleDeps, actor: WorkspaceActor, correlationId: string): TransactionScope {
  return (fn) =>
    withWorkspace(
      deps.pool,
      {
        userId: actor.userId,
        workspaceId: actor.workspaceId,
        correlationId,
        // Support grants are bound to one session; F1 checks it again against the grant.
        ...(actor.kind === 'support' ? { sessionId: actor.sessionId } : {}),
      },
      async (tx, fresh) => {
        if (fresh.role !== actor.role || fresh.tenantId !== actor.tenantId) {
          throw conflict('stale_role', 'your access to this workspace changed; reload and retry');
        }
        return fn(tx);
      },
    );
}

/**
 * Map the few PostgreSQL errors that malformed input or a lost race can cause to domain errors,
 * so an API adapter never shows database text. Everything else propagates unchanged.
 * - 22P02 / 22003: an identifier or number that is not valid for its column (e.g. a non-UUID id).
 * - 40P01 / 40001: deadlock or serialization failure between concurrent commands; safe to retry.
 * - 23505: a unique constraint lost a race the module did not handle (e.g. a duplicate create).
 */
export function mapDatabaseError(error: unknown): unknown {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '22P02' || code === '22003') return validation('invalid_input', 'an identifier or number is not valid');
  if (code === '40P01' || code === '40001') return conflict('concurrent_update', 'a concurrent change won; retry');
  if (code === '23505') return conflict('duplicate', 'this already exists');
  return error;
}

async function mapped<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    throw mapDatabaseError(error);
  }
}

/** Query in the actor's workspace context (membership re-checked; support use is audited by F1). */
export function runQuery<T>(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  fn: (tx: Tx) => Promise<T>,
  correlationId = 'query',
): Promise<T> {
  return mapped(workspaceScope(deps, actor, correlationId)(fn));
}

export interface CommandResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

/**
 * One idempotent command: business writes, audit, outbox event and the action receipt commit in
 * one transaction (core/execution). A retry with the same key returns the stored response; a
 * domain error rolls everything back and stores no receipt, so a later retry is re-evaluated.
 */
export async function runCommand<T>(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  operation: string,
  meta: CommandMeta,
  request: unknown,
  fn: (tx: Tx) => Promise<{ status: number; body: T }>,
): Promise<CommandResult<T>> {
  if (actor.kind === 'support') throw validation('read_only_actor', 'support access is read-only');
  if (!IDEMPOTENCY_KEY.test(meta.idempotencyKey)) {
    throw validation('invalid_idempotency_key', 'Idempotency-Key must be 8-128 characters [A-Za-z0-9._:-]');
  }
  const result = await mapped(
    executeIdempotent(
      workspaceScope(deps, actor, meta.correlationId),
      { idempotencyKey: meta.idempotencyKey, operation, request },
      fn,
    ),
  );
  return { status: result.status, body: result.body as T, replayed: result.replayed };
}

export interface Effect {
  action: string;
  targetType: string;
  targetId: string;
  eventType: string;
  aggregateVersion?: number;
  payload: Record<string, unknown>;
  metadata?: Record<string, string | number | boolean | null>;
}

/** Audit + outbox for one state change, inside the business transaction. */
export async function recordEffect(
  tx: Tx,
  actor: WorkspaceActor,
  correlationId: string,
  effect: Effect,
): Promise<void> {
  const actorType = actor.role === 'service_agent' ? 'service' : 'user';
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType,
    actorId: actor.userId,
    action: effect.action,
    outcome: 'success',
    targetType: effect.targetType,
    targetId: effect.targetId,
    correlationId,
    ...(effect.metadata ? { metadata: effect.metadata } : {}),
  });
  await enqueue(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    type: effect.eventType,
    actorType,
    actorId: actor.userId,
    correlationId,
    aggregateType: effect.targetType,
    aggregateId: effect.targetId,
    ...(effect.aggregateVersion === undefined ? {} : { aggregateVersion: effect.aggregateVersion }),
    payload: effect.payload,
  });
}

/** In-app notification, deduplicated per (recipient, sourceKey). Returns false if it already existed. */
export async function notify(
  tx: Tx,
  input: {
    tenantId: string;
    workspaceId: string;
    recipientUserId: string;
    kind: string;
    sourceKey: string;
    payload: Record<string, string | number | boolean | null>;
  },
): Promise<boolean> {
  // No ON CONFLICT here: PostgreSQL checks ON CONFLICT rows against the SELECT policy, which only
  // shows a user their own notifications. A savepoint turns the dedup violation into "already sent".
  await tx.query('SAVEPOINT notify');
  try {
    await tx.query(
      `INSERT INTO app.notifications (tenant_id, workspace_id, id, recipient_user_id, kind, source_key, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        input.tenantId,
        input.workspaceId,
        randomUUID(),
        input.recipientUserId,
        input.kind,
        input.sourceKey,
        JSON.stringify(input.payload),
      ],
    );
    await tx.query('RELEASE SAVEPOINT notify');
    return true;
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error;
    await tx.query('ROLLBACK TO SAVEPOINT notify');
    return false;
  }
}

export interface NotificationView {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
}

/** The signed-in user's own notifications (RLS restricts rows to the recipient). */
export async function listMyNotifications(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  limit = 50,
): Promise<NotificationView[]> {
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{
      id: string;
      kind: string;
      payload: Record<string, unknown>;
      created_at: Date;
      read_at: Date | null;
    }>(
      `SELECT id, kind, payload, created_at, read_at FROM app.notifications
        WHERE workspace_id = $1 AND recipient_user_id = $2 ORDER BY created_at DESC, id DESC LIMIT $3`,
      [actor.workspaceId, actor.userId, Math.min(Math.max(limit, 1), 100)],
    );
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      payload: r.payload,
      createdAt: r.created_at.toISOString(),
      readAt: r.read_at ? r.read_at.toISOString() : null,
    }));
  });
}
