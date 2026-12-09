import { randomUUID } from 'node:crypto';
import { POLICY_VERSION } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import { PG_UNIQUE_VIOLATION, pgErrorCode, withContext } from '@saas/db';
import { IDEMPOTENCY_KEY } from '@saas/execution';
import { RETRY_DELAY_SQL } from './backoff.js';
import type { HealthState, TaskRisk } from './policy.js';
import { claimableRisks, decideRetry } from './policy.js';

/**
 * Durable tasks (F5-01, F5-02). PostgreSQL is the only authority (ADR-0002); no second scheduler.
 *
 * - The API (app_runtime) enqueues and cancels in its workspace context.
 * - Workers (app_worker) claim across workspaces, heartbeat, complete and fail; every call is
 *   fenced by (task, owner, fencing token, unexpired lease) on database time.
 * - The supervisor sweep (app_worker) turns expired leases into retry, dead letter or unknown outcome.
 *
 * A lease lasts heartbeat_seconds × MISSED_BEATS, so one missed heartbeat never loses the task.
 */

export const MISSED_BEATS = 3;

export type TaskStatus =
  'queued' | 'running' | 'retry_wait' | 'succeeded' | 'failed' | 'cancelled' | 'unknown_outcome' | 'dead';

export interface NewTask {
  tenantId: string;
  workspaceId: string;
  kind: string;
  idempotencyKey: string;
  correlationId: string;
  createdBy?: string | null;
  risk?: TaskRisk;
  priority?: number;
  /** IDs and parameters only. Never secrets or copies of business records. */
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  heartbeatSeconds?: number;
  /** Seconds from now (database time). */
  deadlineSeconds?: number;
}

export interface EnqueueResult {
  id: string;
  created: boolean;
}

const KIND = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const SECRET_KEY = /secret|password|passwd|token|api[_-]?key|credential|private[_-]?key/i;

/** Reject payload keys that look like credentials (spec: tasks and checkpoints carry no secrets). */
export function assertNoSecretKeys(value: unknown, path = 'payload'): void {
  if (value === null || typeof value !== 'object') return;
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) throw new Error(`${path}.${key} looks like a secret; store a reference instead`);
    assertNoSecretKeys(inner, `${path}.${key}`);
  }
}

async function transition(
  tx: Tx,
  row: { tenant_id: string; workspace_id: string; id: string; attempt: number; fencing_token: string | number },
  from: TaskStatus | null,
  to: TaskStatus,
  actor: string,
  reason: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO app.durable_task_transitions
       (tenant_id, workspace_id, task_id, from_status, to_status, actor, reason, attempt, fencing_token)
     VALUES ($1, $2, $3, $4, $5, $6, left($7, 200), $8, $9)`,
    [row.tenant_id, row.workspace_id, row.id, from, to, actor, reason, row.attempt, row.fencing_token],
  );
}

/**
 * Enqueue in the caller's transaction (workspace context, app_runtime), so the task commits with
 * the business write that asked for it. Idempotent per (workspace, kind, idempotency key).
 */
export async function enqueue(tx: Tx, task: NewTask): Promise<EnqueueResult> {
  if (!KIND.test(task.kind) || task.kind.length > 100) throw new Error('invalid task kind');
  if (!IDEMPOTENCY_KEY.test(task.idempotencyKey)) throw new Error('invalid idempotency key');
  assertNoSecretKeys(task.payload ?? {});
  const id = randomUUID();
  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO app.durable_tasks (tenant_id, workspace_id, id, kind, risk, priority, payload, correlation_id,
       idempotency_key, policy_version, created_by, max_attempts, retry_base_ms, retry_max_ms, heartbeat_seconds,
       deadline_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             CASE WHEN $16::integer IS NULL THEN NULL ELSE now() + make_interval(secs => $16::integer) END)
     ON CONFLICT (workspace_id, kind, idempotency_key) DO NOTHING
     RETURNING id`,
    [
      task.tenantId,
      task.workspaceId,
      id,
      task.kind,
      task.risk ?? 'high',
      task.priority ?? 0,
      JSON.stringify(task.payload ?? {}),
      task.correlationId,
      task.idempotencyKey,
      POLICY_VERSION,
      task.createdBy ?? null,
      task.maxAttempts ?? 5,
      task.retryBaseMs ?? 1000,
      task.retryMaxMs ?? 300_000,
      task.heartbeatSeconds ?? 10,
      task.deadlineSeconds ?? null,
    ],
  );
  if (inserted.rows[0]) {
    await transition(
      tx,
      { tenant_id: task.tenantId, workspace_id: task.workspaceId, id, attempt: 0, fencing_token: 0 },
      null,
      'queued',
      task.createdBy ?? 'system',
      'enqueued',
    );
    return { id, created: true };
  }
  const existing = await tx.query<{ id: string }>(
    `SELECT id FROM app.durable_tasks WHERE workspace_id = $1 AND kind = $2 AND idempotency_key = $3`,
    [task.workspaceId, task.kind, task.idempotencyKey],
  );
  const row = existing.rows[0];
  if (!row) throw new Error('idempotent enqueue found no task');
  return { id: row.id, created: false };
}

export interface TaskView {
  id: string;
  kind: string;
  status: TaskStatus;
  attempt: number;
  maxAttempts: number;
  fencingToken: number;
  progress: unknown;
  lastError: string | null;
  cancelRequested: boolean;
}

/** Read a task in the caller's workspace context (RLS limits it to that workspace). */
export async function getTask(tx: Tx, id: string): Promise<TaskView | null> {
  const r = await tx.query<{
    id: string;
    kind: string;
    status: TaskStatus;
    attempt: number;
    max_attempts: number;
    fencing_token: string;
    progress: unknown;
    last_error: string | null;
    cancel_requested_at: Date | null;
  }>(
    `SELECT id, kind, status, attempt, max_attempts, fencing_token, progress, last_error, cancel_requested_at
       FROM app.durable_tasks WHERE id = $1`,
    [id],
  );
  const t = r.rows[0];
  if (!t) return null;
  return {
    id: t.id,
    kind: t.kind,
    status: t.status,
    attempt: t.attempt,
    maxAttempts: t.max_attempts,
    fencingToken: Number(t.fencing_token),
    progress: t.progress,
    lastError: t.last_error,
    cancelRequested: t.cancel_requested_at !== null,
  };
}

/**
 * Ask for cancellation (app_runtime, workspace context). A queued task is cancelled by the next
 * sweep; a running one learns it from its next heartbeat and acknowledges. Returns false when the
 * task is not visible or already finished.
 */
export async function requestCancel(tx: Tx, id: string): Promise<boolean> {
  const r = await tx.query(
    `UPDATE app.durable_tasks SET cancel_requested_at = coalesce(cancel_requested_at, now()), updated_at = now()
      WHERE id = $1 AND status IN ('queued', 'running', 'retry_wait')`,
    [id],
  );
  return r.rowCount === 1;
}

// --- Worker side (app_worker) -------------------------------------------------------------------

export interface Lease {
  tenantId: string;
  workspaceId: string;
  taskId: string;
  kind: string;
  workerId: string;
  fencingToken: number;
  attempt: number;
  payload: Record<string, unknown>;
  correlationId: string;
  heartbeatSeconds: number;
}

interface ClaimRow {
  tenant_id: string;
  workspace_id: string;
  id: string;
  kind: string;
  fencing_token: string;
  attempt: number;
  payload: Record<string, unknown>;
  correlation_id: string;
  heartbeat_seconds: number;
}

export interface ClaimOptions {
  workerId: string;
  limit: number;
  /** Fair share: at most this many running tasks per workspace across all workers. */
  perWorkspaceLimit?: number;
  kinds?: readonly string[];
}

const CLAIM_LOCK = 'app.durable_tasks.claim';

/**
 * Claim due tasks for a registered worker. The worker's health decides which risk classes it may
 * run (policy.claimableRisks); an unregistered, quarantined, dead or in-therapy worker gets
 * nothing. Claims are serialized by a transaction advisory lock so the per-workspace limit is
 * exact; candidates are taken round-robin across workspaces (rank within workspace first).
 */
export async function claim(pool: Pool, options: ClaimOptions): Promise<Lease[]> {
  return withContext(pool, {}, async (tx) => {
    const node = await tx.query<{ state: HealthState }>(`SELECT state FROM app.worker_nodes WHERE id = $1 FOR SHARE`, [
      options.workerId,
    ]);
    const risks = claimableRisks(node.rows[0]?.state ?? null);
    if (risks.length === 0) return [];
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [CLAIM_LOCK]);
    const { rows } = await tx.query<ClaimRow>(
      `WITH running AS (
         SELECT workspace_id, count(*)::integer AS n FROM app.durable_tasks WHERE status = 'running' GROUP BY workspace_id
       ), candidates AS (
         SELECT t.workspace_id, t.id, t.priority, t.available_at,
                row_number() OVER (PARTITION BY t.workspace_id ORDER BY t.priority DESC, t.available_at, t.id) AS rn,
                coalesce(r.n, 0) AS n
           FROM app.durable_tasks t LEFT JOIN running r USING (workspace_id)
          WHERE t.status IN ('queued', 'retry_wait') AND t.available_at <= now()
            AND t.cancel_requested_at IS NULL AND (t.deadline_at IS NULL OR t.deadline_at > now())
            AND t.risk = ANY($3::text[]) AND ($4::text[] IS NULL OR t.kind = ANY($4::text[]))
       ), picked AS (
         SELECT workspace_id, id FROM candidates WHERE rn + n <= $2
          ORDER BY rn, priority DESC, available_at, id LIMIT $5
       )
       UPDATE app.durable_tasks t
          SET status = 'running', attempt = t.attempt + 1, fencing_token = t.fencing_token + 1,
              lease_owner = $1, lease_expires_at = now() + make_interval(secs => t.heartbeat_seconds * ${String(MISSED_BEATS)}),
              heartbeat_at = now(), updated_at = now()
         FROM picked p
        WHERE t.workspace_id = p.workspace_id AND t.id = p.id AND t.status IN ('queued', 'retry_wait')
       RETURNING t.tenant_id, t.workspace_id, t.id, t.kind, t.fencing_token, t.attempt, t.payload, t.correlation_id,
                 t.heartbeat_seconds`,
      [options.workerId, options.perWorkspaceLimit ?? 4, risks, options.kinds ?? null, options.limit],
    );
    const leases: Lease[] = [];
    for (const r of rows) {
      await transition(tx, { ...r, fencing_token: r.fencing_token }, null, 'running', options.workerId, 'claimed');
      leases.push({
        tenantId: r.tenant_id,
        workspaceId: r.workspace_id,
        taskId: r.id,
        kind: r.kind,
        workerId: options.workerId,
        fencingToken: Number(r.fencing_token),
        attempt: r.attempt,
        payload: r.payload,
        correlationId: r.correlation_id,
        heartbeatSeconds: r.heartbeat_seconds,
      });
    }
    return leases;
  });
}

/** SQL predicate: the lease is still held by this worker with this token, on database time. */
export const FENCE_SQL = `status = 'running' AND lease_owner = $3 AND fencing_token = $4 AND lease_expires_at > now()`;

export interface HeartbeatResult {
  /** False: the lease is lost (expired, revoked or taken over). Stop work at once. */
  held: boolean;
  cancelRequested: boolean;
}

/** Extend the lease and store progress. Progress lets the next attempt resume (F5-01). */
export async function heartbeat(pool: Pool, lease: Lease, progress?: unknown): Promise<HeartbeatResult> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{ cancel_requested_at: Date | null }>(
      `UPDATE app.durable_tasks
          SET heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => heartbeat_seconds * ${String(MISSED_BEATS)}),
              progress = CASE WHEN $5::jsonb IS NULL THEN progress ELSE $5::jsonb END, updated_at = now()
        WHERE workspace_id = $1 AND id = $2 AND ${FENCE_SQL}
        RETURNING cancel_requested_at`,
      [
        lease.workspaceId,
        lease.taskId,
        lease.workerId,
        lease.fencingToken,
        progress === undefined ? null : JSON.stringify(progress),
      ],
    );
    const row = r.rows[0];
    return { held: row !== undefined, cancelRequested: row?.cancel_requested_at != null };
  });
}

/** Last stored progress of a task, for a new attempt to resume from (worker side). */
export async function lastProgress(pool: Pool, lease: Lease): Promise<unknown> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{ progress: unknown }>(
      `SELECT progress FROM app.durable_tasks WHERE workspace_id = $1 AND id = $2`,
      [lease.workspaceId, lease.taskId],
    );
    return r.rows[0]?.progress ?? null;
  });
}

async function finish(
  pool: Pool,
  lease: Lease,
  to: TaskStatus,
  reason: string,
  setSql: string,
  extra: unknown[] = [],
): Promise<boolean> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      attempt: number;
      fencing_token: string;
    }>(
      `UPDATE app.durable_tasks
          SET ${setSql}, lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
        WHERE workspace_id = $1 AND id = $2 AND ${FENCE_SQL}
        RETURNING tenant_id, workspace_id, id, attempt, fencing_token`,
      [lease.workspaceId, lease.taskId, lease.workerId, lease.fencingToken, ...extra],
    );
    const row = r.rows[0];
    if (!row) return false;
    await transition(tx, row, 'running', to, lease.workerId, reason);
    return true;
  });
}

/** Mark the task succeeded. False when the lease was lost: a stale attempt cannot complete. */
export function complete(pool: Pool, lease: Lease): Promise<boolean> {
  return finish(pool, lease, 'succeeded', 'completed', `status = 'succeeded', finished_at = now(), last_error = NULL`);
}

/** Acknowledge a requested cancellation after cleanup. */
export function acknowledgeCancel(pool: Pool, lease: Lease): Promise<boolean> {
  return finish(pool, lease, 'cancelled', 'cancellation acknowledged', `status = 'cancelled', finished_at = now()`);
}

export interface FailOptions {
  /** False for permanent errors (validation, authorization): no retry. */
  retryable?: boolean;
}

/**
 * Record a failed attempt. Outcome (policy.decideRetry): retry_wait with backoff and jitter on
 * database time, dead letter after the last attempt, failed for permanent errors, or
 * unknown_outcome when an external step started without confirmation. Returns null when the lease
 * was lost.
 */
export async function fail(
  pool: Pool,
  lease: Lease,
  error: string,
  options: FailOptions = {},
): Promise<TaskStatus | null> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      attempt: number;
      max_attempts: number;
      fencing_token: string;
      deadline_passed: boolean;
      unconfirmed: boolean;
    }>(
      `SELECT t.tenant_id, t.workspace_id, t.id, t.attempt, t.max_attempts, t.fencing_token,
              (t.deadline_at IS NOT NULL AND t.deadline_at <= now()) AS deadline_passed,
              EXISTS (SELECT 1 FROM app.durable_task_steps s
                       WHERE s.workspace_id = t.workspace_id AND s.task_id = t.id AND s.state = 'started') AS unconfirmed
         FROM app.durable_tasks t
        WHERE t.workspace_id = $1 AND t.id = $2 AND t.${FENCE_SQL.replaceAll(' AND ', ' AND t.')}
        FOR UPDATE`,
      [lease.workspaceId, lease.taskId, lease.workerId, lease.fencingToken],
    );
    const row = r.rows[0];
    if (!row) return null;
    const outcome = decideRetry({
      attempt: row.attempt,
      maxAttempts: row.max_attempts,
      unconfirmedExternalStep: row.unconfirmed,
      retryable: options.retryable ?? true,
      deadlinePassed: row.deadline_passed,
    });
    await settle(tx, row, outcome, error);
    await transition(tx, row, 'running', outcome, lease.workerId, `attempt failed: ${error}`);
    return outcome;
  });
}

/** Apply a retry outcome to a locked row and release its lease. */
async function settle(
  tx: Tx,
  row: { workspace_id: string; id: string },
  outcome: TaskStatus,
  error: string,
  revoke = false,
): Promise<void> {
  await tx.query(
    `UPDATE app.durable_tasks
        SET status = $3, lease_owner = NULL, lease_expires_at = NULL, last_error = left($4, 1000), updated_at = now(),
            fencing_token = fencing_token + CASE WHEN $5 THEN 1 ELSE 0 END,
            available_at = CASE WHEN $3 = 'retry_wait'
                                THEN now() + make_interval(secs => (${RETRY_DELAY_SQL}) / 1000)
                                ELSE available_at END,
            finished_at = CASE WHEN $3 IN ('failed', 'dead', 'unknown_outcome') THEN now() ELSE finished_at END
      WHERE workspace_id = $1 AND id = $2`,
    [row.workspace_id, row.id, outcome, error, revoke],
  );
}

export interface SweepResult {
  expired: number;
  retried: number;
  dead: number;
  failed: number;
  unknown: number;
  cancelled: number;
}

/**
 * Supervisor sweep (app_worker): revoke expired leases (fencing token + 1, so the stale holder can
 * no longer write), then decide retry / dead letter / failed / unknown outcome; cancel queued tasks
 * that asked for it; fail queued tasks past their deadline. Batched and SKIP LOCKED, so concurrent
 * sweeps never wait on each other or on a running effect transaction.
 */
export async function sweep(pool: Pool, options: { limit?: number; actor?: string } = {}): Promise<SweepResult> {
  const limit = options.limit ?? 500;
  const actor = options.actor ?? 'supervisor';
  return withContext(pool, {}, async (tx) => {
    const result: SweepResult = { expired: 0, retried: 0, dead: 0, failed: 0, unknown: 0, cancelled: 0 };
    const expired = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      attempt: number;
      max_attempts: number;
      fencing_token: string;
      deadline_passed: boolean;
      cancel_requested: boolean;
      unconfirmed: boolean;
    }>(
      `SELECT t.tenant_id, t.workspace_id, t.id, t.attempt, t.max_attempts, t.fencing_token,
              (t.deadline_at IS NOT NULL AND t.deadline_at <= now()) AS deadline_passed,
              t.cancel_requested_at IS NOT NULL AS cancel_requested,
              EXISTS (SELECT 1 FROM app.durable_task_steps s
                       WHERE s.workspace_id = t.workspace_id AND s.task_id = t.id AND s.state = 'started') AS unconfirmed
         FROM app.durable_tasks t
        WHERE t.status = 'running' AND t.lease_expires_at <= now()
        ORDER BY t.lease_expires_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    for (const row of expired.rows) {
      result.expired += 1;
      const outcome: TaskStatus =
        row.cancel_requested && !row.unconfirmed
          ? 'cancelled'
          : decideRetry({
              attempt: row.attempt,
              maxAttempts: row.max_attempts,
              unconfirmedExternalStep: row.unconfirmed,
              retryable: true,
              deadlinePassed: row.deadline_passed,
            });
      await settle(tx, row, outcome, 'lease expired (lost heartbeat or crash)', true);
      if (outcome === 'cancelled') {
        await tx.query(`UPDATE app.durable_tasks SET finished_at = now() WHERE workspace_id = $1 AND id = $2`, [
          row.workspace_id,
          row.id,
        ]);
      }
      await transition(
        tx,
        { ...row, fencing_token: Number(row.fencing_token) + 1 },
        'running',
        outcome,
        actor,
        'lease expired',
      );
      bump(result, outcome);
    }
    const idle = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      attempt: number;
      fencing_token: string;
      status: TaskStatus;
      cancel_requested: boolean;
    }>(
      `SELECT tenant_id, workspace_id, id, attempt, fencing_token, status, cancel_requested_at IS NOT NULL AS cancel_requested
         FROM app.durable_tasks
        WHERE status IN ('queued', 'retry_wait')
          AND (cancel_requested_at IS NOT NULL OR (deadline_at IS NOT NULL AND deadline_at <= now()))
        LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    for (const row of idle.rows) {
      const to: TaskStatus = row.cancel_requested ? 'cancelled' : 'failed';
      await tx.query(
        `UPDATE app.durable_tasks SET status = $3, finished_at = now(), updated_at = now(),
                last_error = CASE WHEN $3 = 'failed' THEN 'deadline exceeded' ELSE last_error END
          WHERE workspace_id = $1 AND id = $2`,
        [row.workspace_id, row.id, to],
      );
      await transition(
        tx,
        row,
        row.status,
        to,
        actor,
        to === 'cancelled' ? 'cancelled before start' : 'deadline exceeded',
      );
      bump(result, to);
    }
    return result;
  });
}

function bump(result: SweepResult, outcome: TaskStatus): void {
  if (outcome === 'retry_wait') result.retried += 1;
  else if (outcome === 'dead') result.dead += 1;
  else if (outcome === 'failed') result.failed += 1;
  else if (outcome === 'unknown_outcome') result.unknown += 1;
  else if (outcome === 'cancelled') result.cancelled += 1;
}

/**
 * Revoke every lease a worker holds (quarantine, death, therapy). Same decision as an expired
 * lease, without waiting for expiry. Returns the number of revoked tasks.
 */
export async function revokeWorkerLeases(tx: Tx, workerId: string, actor: string, reason: string): Promise<number> {
  const held = await tx.query<{
    tenant_id: string;
    workspace_id: string;
    id: string;
    attempt: number;
    max_attempts: number;
    fencing_token: string;
    deadline_passed: boolean;
    unconfirmed: boolean;
  }>(
    `SELECT t.tenant_id, t.workspace_id, t.id, t.attempt, t.max_attempts, t.fencing_token,
            (t.deadline_at IS NOT NULL AND t.deadline_at <= now()) AS deadline_passed,
            EXISTS (SELECT 1 FROM app.durable_task_steps s
                     WHERE s.workspace_id = t.workspace_id AND s.task_id = t.id AND s.state = 'started') AS unconfirmed
       FROM app.durable_tasks t
      WHERE t.status = 'running' AND t.lease_owner = $1
      FOR UPDATE`,
    [workerId],
  );
  for (const row of held.rows) {
    const outcome = decideRetry({
      attempt: row.attempt,
      // A revoked attempt does not use up the budget: the worker, not the task, was at fault.
      maxAttempts: row.max_attempts + 1,
      unconfirmedExternalStep: row.unconfirmed,
      retryable: true,
      deadlinePassed: row.deadline_passed,
    });
    await settle(tx, row, outcome, `lease revoked: ${reason}`, true);
    await transition(
      tx,
      { ...row, fencing_token: Number(row.fencing_token) + 1 },
      'running',
      outcome,
      actor,
      `lease revoked: ${reason}`,
    );
  }
  return held.rows.length;
}

/**
 * Controlled replay of a dead-lettered task, or of an unknown outcome after reconciliation
 * confirmed the external effect did NOT happen. Gives the task `extraAttempts` more attempts.
 * Worker-side operation for operators; the reason is recorded.
 */
export async function replay(
  pool: Pool,
  ref: { workspaceId: string; taskId: string },
  actor: string,
  reason: string,
  extraAttempts = 1,
): Promise<boolean> {
  if (extraAttempts < 1 || extraAttempts > 10) throw new Error('extraAttempts must be between 1 and 10');
  return withContext(pool, {}, async (tx) => {
    const current = await tx.query<{ status: TaskStatus }>(
      `SELECT status FROM app.durable_tasks WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [ref.workspaceId, ref.taskId],
    );
    const from = current.rows[0]?.status;
    if (from !== 'dead' && from !== 'unknown_outcome') return false;
    // An unknown outcome is replayable only after reconciliation recorded its external step as
    // failed (effects.reconcileExternalStep); otherwise the replay could repeat the effect.
    const open = await tx.query(
      `SELECT 1 FROM app.durable_task_steps WHERE workspace_id = $1 AND task_id = $2 AND state = 'started'`,
      [ref.workspaceId, ref.taskId],
    );
    if ((open.rowCount ?? 0) > 0) return false;
    const r = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      attempt: number;
      fencing_token: string;
    }>(
      `UPDATE app.durable_tasks
          SET status = 'queued', available_at = now(), finished_at = NULL, updated_at = now(),
              max_attempts = least(25, greatest(max_attempts, attempt) + $3)
        WHERE workspace_id = $1 AND id = $2
        RETURNING tenant_id, workspace_id, id, attempt, fencing_token`,
      [ref.workspaceId, ref.taskId, extraAttempts],
    );
    const row = r.rows[0];
    if (!row) return false;
    await transition(tx, row, from, 'queued', actor, `replay: ${reason}`);
    return true;
  });
}

/**
 * Close an unknown outcome after reconciliation showed the external effect DID happen.
 */
export async function resolveUnknownAsSucceeded(
  pool: Pool,
  ref: { workspaceId: string; taskId: string },
  actor: string,
  evidence: string,
): Promise<boolean> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      attempt: number;
      fencing_token: string;
    }>(
      `UPDATE app.durable_tasks SET status = 'succeeded', finished_at = now(), updated_at = now()
        WHERE workspace_id = $1 AND id = $2 AND status = 'unknown_outcome'
        RETURNING tenant_id, workspace_id, id, attempt, fencing_token`,
      [ref.workspaceId, ref.taskId],
    );
    const row = r.rows[0];
    if (!row) return false;
    await transition(tx, row, 'unknown_outcome', 'succeeded', actor, `reconciled: ${evidence}`);
    return true;
  });
}

export function isUniqueViolation(error: unknown): boolean {
  return pgErrorCode(error) === PG_UNIQUE_VIOLATION;
}
