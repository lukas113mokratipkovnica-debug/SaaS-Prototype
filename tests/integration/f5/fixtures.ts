// Shared fixtures for the F5 (Phase 05) integration tests. SYNTHETIC TEST DATA ONLY.
// Requires a bootstrapped and migrated PostgreSQL (docs/HANDOFF.md). Fails, never skips, without it.
import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { Pool, Tx } from '@saas/db';
import { createPool, withContext } from '@saas/db';
import type { Lease, NewTask } from '@saas/durable-tasks';
import { enqueue, evaluateWorker, registerWorker } from '@saas/durable-tasks';
import type { Org } from '../f3/fixtures.js';
import { seedOrg } from '../f3/fixtures.js';

export { seedOrg };
export type { Org };

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).`);
  return value;
}

export const runtime: Pool = createPool(requireEnv('DATABASE_URL'), { max: 6, applicationName: 'f5-tests' });
export const worker: Pool = createPool(requireEnv('DATABASE_WORKER_URL'), {
  max: 6,
  applicationName: 'f5-tests-worker',
});

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Unique worker id per test, so runs never share health state. */
export function workerId(label: string): string {
  return `test-${label}-${randomUUID().slice(0, 8)}`;
}

export const GOOD = {
  samples: 50,
  successRate: 1,
  p95LatencyMs: 50,
  latencyBudgetMs: 500,
  resourcePressure: 0.1,
  validationFailureRate: 0,
};
export const POOR = { ...GOOD, successRate: 0.6, p95LatencyMs: 900, resourcePressure: 0.6 }; // ~0.62: degraded
export const FAILING = {
  ...GOOD,
  successRate: 0.1,
  p95LatencyMs: 5000,
  resourcePressure: 0.9,
  validationFailureRate: 0.5,
};

/** Register a worker and pass its probation with three good evaluations. */
export async function healthyWorker(label: string, zone = 'zone-a'): Promise<string> {
  const id = workerId(label);
  await registerWorker(worker, id, zone);
  for (let i = 0; i < 3; i++) await evaluateWorker(worker, id, GOOD);
  return id;
}

export async function enqueueIn(org: Org, task: Partial<NewTask> & { kind?: string } = {}): Promise<string> {
  return withContext(runtime, { tenantId: org.tenantId, workspaceId: org.workspaceId }, async (tx) => {
    const r = await enqueue(tx, {
      tenantId: org.tenantId,
      workspaceId: org.workspaceId,
      kind: 'test.f5_task',
      idempotencyKey: `key-${randomUUID()}`,
      correlationId: `corr-${randomUUID()}`,
      retryBaseMs: 100,
      retryMaxMs: 400,
      heartbeatSeconds: 1,
      ...task,
    });
    return r.id;
  });
}

/** The business effect used by the tests: one audit event per run, counted afterwards. */
export async function effect(tx: Tx, lease: Lease): Promise<{ ok: true }> {
  await recordAudit(tx, {
    tenantId: lease.tenantId,
    workspaceId: lease.workspaceId,
    actorType: 'system',
    actorId: null,
    action: 'test.durable_effect',
    outcome: 'success',
    targetType: 'durable_task',
    targetId: lease.taskId,
    correlationId: lease.correlationId,
  });
  return { ok: true };
}

export async function effectCount(org: Org, taskId: string): Promise<number> {
  return withContext(runtime, { tenantId: org.tenantId, workspaceId: org.workspaceId }, async (tx) => {
    const r = await tx.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM app.audit_events WHERE action = 'test.durable_effect' AND target_id = $1`,
      [taskId],
    );
    return r.rows[0]?.n ?? 0;
  });
}

/** Read a task row as the worker (cross-workspace by design). */
export async function row(taskId: string): Promise<Record<string, unknown>> {
  return withContext(worker, {}, async (tx) => {
    const r = await tx.query(
      `SELECT status, attempt, fencing_token::integer AS fencing_token, lease_owner, last_error,
              extract(epoch FROM (available_at - now())) * 1000 AS due_in_ms, max_attempts
         FROM app.durable_tasks WHERE id = $1`,
      [taskId],
    );
    return r.rows[0] ?? {};
  });
}

/** Wait until the lease of a 1-second-heartbeat task has expired (3 missed beats) on database time. */
export const LEASE_EXPIRY_MS = 3_300;

export async function newOrgs(): Promise<[Org, Org]> {
  return [await seedOrg('f5-alpha', {}), await seedOrg('f5-beta', {})];
}

export async function auditTargets(org: Org): Promise<number> {
  return withContext(runtime, { tenantId: org.tenantId, workspaceId: org.workspaceId }, async (tx) => {
    const r = await tx.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM app.audit_events WHERE action = 'test.durable_effect'`,
    );
    return r.rows[0]?.n ?? 0;
  });
}

/** A task kind unique to one test run, so tasks left by earlier runs are never claimed. */
export function uniqueKind(label: string): string {
  return `test.${label}_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
}
