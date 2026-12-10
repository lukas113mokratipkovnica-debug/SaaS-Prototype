import { createHash } from 'node:crypto';
import { POLICY_VERSION } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';
import { canonicalJson } from '@saas/execution';
import type { Lease } from './tasks.js';
import { assertNoSecretKeys, FENCE_SQL } from './tasks.js';

/**
 * Fenced business effects, step receipts and checkpoints (F5-02). These run as app_runtime in the
 * task's workspace context, so business writes stay under forced RLS.
 *
 * Every effect transaction first locks the task row and checks holder, fencing token, unexpired
 * lease (database time) and policy version. The lock is held until commit, so the supervisor cannot
 * revoke the lease between the check and the write (no TOCTOU), and a stale holder's write is
 * rejected once the token moved on.
 */

export class LeaseLostError extends Error {
  constructor() {
    super('lease lost: the task was revoked, expired or taken over');
    this.name = 'LeaseLostError';
  }
}

export class PolicyVersionChangedError extends Error {
  constructor() {
    super('policy version changed since the task was created');
    this.name = 'PolicyVersionChangedError';
  }
}

export class UnknownOutcomeError extends Error {
  constructor(stepKey: string) {
    super(`external step ${stepKey} started earlier without confirmation: reconcile before retrying`);
    this.name = 'UnknownOutcomeError';
  }
}

export class CheckpointIntegrityError extends Error {
  constructor() {
    super('checkpoint integrity check failed');
    this.name = 'CheckpointIntegrityError';
  }
}

function contextOf(lease: Pick<Lease, 'tenantId' | 'workspaceId'>) {
  return { tenantId: lease.tenantId, workspaceId: lease.workspaceId };
}

/** Lock the task row and verify the lease. Throws LeaseLostError or PolicyVersionChangedError. */
export async function lockFenced(tx: Tx, lease: Lease): Promise<void> {
  const r = await tx.query<{ policy_version: string }>(
    `SELECT policy_version FROM app.durable_tasks WHERE workspace_id = $1 AND id = $2 AND ${FENCE_SQL} FOR UPDATE`,
    [lease.workspaceId, lease.taskId, lease.workerId, lease.fencingToken],
  );
  const row = r.rows[0];
  if (!row) throw new LeaseLostError();
  if (row.policy_version !== POLICY_VERSION) throw new PolicyVersionChangedError();
}

export interface StepResult<T> {
  result: T;
  /** True when an earlier attempt already did this step: the effect was not run again. */
  replayed: boolean;
}

/**
 * Run a local step exactly once per task: the business write and its receipt commit together in
 * one fenced transaction. A retried attempt gets the stored result back instead of a second effect.
 * `fn` must only write through `tx` (no external calls).
 */
export async function runLocalStep<T>(
  runtimePool: Pool,
  lease: Lease,
  stepKey: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<StepResult<T>> {
  return withContext(runtimePool, contextOf(lease), async (tx) => {
    await lockFenced(tx, lease);
    const done = await tx.query<{ result: T }>(
      `SELECT result FROM app.durable_task_steps WHERE workspace_id = $1 AND task_id = $2 AND step_key = $3`,
      [lease.workspaceId, lease.taskId, stepKey],
    );
    if (done.rows[0]) return { result: done.rows[0].result, replayed: true };
    const result = await fn(tx);
    await tx.query(
      `INSERT INTO app.durable_task_steps (tenant_id, workspace_id, task_id, step_key, kind, state, result, attempt, fencing_token)
       VALUES ($1, $2, $3, $4, 'local', 'done', $5, $6, $7)`,
      [
        lease.tenantId,
        lease.workspaceId,
        lease.taskId,
        stepKey,
        result === undefined ? null : JSON.stringify(result),
        lease.attempt,
        lease.fencingToken,
      ],
    );
    return { result, replayed: false };
  });
}

export type ExternalStepStart = { status: 'start'; idempotencyKey: string } | { status: 'confirmed'; result: unknown };

/**
 * Record the intent of an external call before making it (commit first, call after). If this
 * attempt crashes between start and confirm, the step stays `started` and the task ends in
 * `unknown_outcome`: never a blind retry of a payment, fiscalization or purchase order.
 * Pass `idempotencyKey` to the provider when it supports one.
 */
export async function beginExternalStep(runtimePool: Pool, lease: Lease, stepKey: string): Promise<ExternalStepStart> {
  return withContext(runtimePool, contextOf(lease), async (tx) => {
    await lockFenced(tx, lease);
    const existing = await tx.query<{ state: string; result: unknown }>(
      `SELECT state, result FROM app.durable_task_steps WHERE workspace_id = $1 AND task_id = $2 AND step_key = $3`,
      [lease.workspaceId, lease.taskId, stepKey],
    );
    const row = existing.rows[0];
    if (row?.state === 'confirmed') return { status: 'confirmed', result: row.result };
    if (row?.state === 'started') throw new UnknownOutcomeError(stepKey);
    if (row?.state === 'failed') {
      // Reconciliation proved the earlier call did not happen: start again.
      await tx.query(
        `UPDATE app.durable_task_steps SET state = 'started', result = NULL, attempt = $4, fencing_token = $5, updated_at = now()
          WHERE workspace_id = $1 AND task_id = $2 AND step_key = $3`,
        [lease.workspaceId, lease.taskId, stepKey, lease.attempt, lease.fencingToken],
      );
    } else {
      await tx.query(
        `INSERT INTO app.durable_task_steps (tenant_id, workspace_id, task_id, step_key, kind, state, attempt, fencing_token)
         VALUES ($1, $2, $3, $4, 'external', 'started', $5, $6)`,
        [lease.tenantId, lease.workspaceId, lease.taskId, stepKey, lease.attempt, lease.fencingToken],
      );
    }
    return { status: 'start', idempotencyKey: `${lease.taskId}:${stepKey}` };
  });
}

/**
 * Record the outcome of an external call. Allowed for the attempt that started it even after its
 * lease was lost: the call happened, and recording it prevents a false unknown outcome.
 */
export async function confirmExternalStep(
  runtimePool: Pool,
  lease: Lease,
  stepKey: string,
  outcome: { ok: true; result?: unknown } | { ok: false },
): Promise<boolean> {
  return withContext(runtimePool, contextOf(lease), async (tx) => {
    const r = await tx.query(
      `UPDATE app.durable_task_steps SET state = $6, result = $7, updated_at = now()
        WHERE workspace_id = $1 AND task_id = $2 AND step_key = $3 AND state = 'started'
          AND attempt = $4 AND fencing_token = $5`,
      [
        lease.workspaceId,
        lease.taskId,
        stepKey,
        lease.attempt,
        lease.fencingToken,
        outcome.ok ? 'confirmed' : 'failed',
        outcome.ok && outcome.result !== undefined ? JSON.stringify(outcome.result) : null,
      ],
    );
    return r.rowCount === 1;
  });
}

/**
 * Operator reconciliation of an unknown outcome, in the task's workspace context, after checking
 * the provider's status. Then call tasks.resolveUnknownAsSucceeded (happened) or tasks.replay (did not).
 */
export async function reconcileExternalStep(
  runtimePool: Pool,
  ref: { tenantId: string; workspaceId: string; taskId: string },
  stepKey: string,
  happened: boolean,
  result?: unknown,
): Promise<boolean> {
  return withContext(runtimePool, contextOf(ref), async (tx) => {
    const r = await tx.query(
      `UPDATE app.durable_task_steps SET state = $4, result = $5, updated_at = now()
        WHERE workspace_id = $1 AND task_id = $2 AND step_key = $3 AND state = 'started'`,
      [
        ref.workspaceId,
        ref.taskId,
        stepKey,
        happened ? 'confirmed' : 'failed',
        result === undefined ? null : JSON.stringify(result),
      ],
    );
    return r.rowCount === 1;
  });
}

// --- Checkpoints --------------------------------------------------------------------------------

function digest(schemaVersion: number, state: unknown): string {
  return createHash('sha256')
    .update(`${String(schemaVersion)}\n${canonicalJson(state)}`)
    .digest('hex');
}

/**
 * Write the next checkpoint version inside a fenced transaction (for example inside runLocalStep).
 * Minimal, versioned, tenant-scoped, integrity-checked; keys that look like secrets are rejected.
 */
export async function writeCheckpoint(
  tx: Tx,
  lease: Lease,
  schemaVersion: number,
  state: Record<string, unknown>,
): Promise<number> {
  assertNoSecretKeys(state, 'checkpoint');
  await lockFenced(tx, lease);
  const r = await tx.query<{ version: number }>(
    `INSERT INTO app.durable_task_checkpoints
       (tenant_id, workspace_id, task_id, version, schema_version, state, sha256, attempt, fencing_token)
     SELECT $1, $2, $3, coalesce(max(version), 0) + 1, $4, $5, $6, $7, $8
       FROM app.durable_task_checkpoints WHERE workspace_id = $2 AND task_id = $3
     RETURNING version`,
    [
      lease.tenantId,
      lease.workspaceId,
      lease.taskId,
      schemaVersion,
      JSON.stringify(state),
      digest(schemaVersion, state),
      lease.attempt,
      lease.fencingToken,
    ],
  );
  const row = r.rows[0];
  if (!row) throw new Error('checkpoint not written');
  return row.version;
}

/** Fenced checkpoint in its own transaction. */
export function checkpoint(
  runtimePool: Pool,
  lease: Lease,
  schemaVersion: number,
  state: Record<string, unknown>,
): Promise<number> {
  return withContext(runtimePool, contextOf(lease), (tx) => writeCheckpoint(tx, lease, schemaVersion, state));
}

export interface LoadedCheckpoint {
  version: number;
  schemaVersion: number;
  state: Record<string, unknown>;
}

/** Latest checkpoint of the task, verified. Throws CheckpointIntegrityError on a mismatch. */
export async function loadCheckpoint(runtimePool: Pool, lease: Lease): Promise<LoadedCheckpoint | null> {
  return withContext(
    runtimePool,
    contextOf(lease),
    async (tx) => {
      const r = await tx.query<{
        version: number;
        schema_version: number;
        state: Record<string, unknown>;
        sha256: string;
      }>(
        `SELECT version, schema_version, state, sha256 FROM app.durable_task_checkpoints
          WHERE workspace_id = $1 AND task_id = $2 ORDER BY version DESC LIMIT 1`,
        [lease.workspaceId, lease.taskId],
      );
      const row = r.rows[0];
      if (!row) return null;
      if (digest(row.schema_version, row.state) !== row.sha256) throw new CheckpointIntegrityError();
      return { version: row.version, schemaVersion: row.schema_version, state: row.state };
    },
    { readOnly: true },
  );
}
