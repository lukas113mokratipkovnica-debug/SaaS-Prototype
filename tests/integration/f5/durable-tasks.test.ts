// F5-01 / F5-02 durable tasks against a real PostgreSQL: claim, heartbeat, fencing, retry with
// backoff on database time, dead letter, replay, unknown outcome, cancellation, checkpoints,
// tenant fairness and cross-tenant isolation. SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import { withContext } from '@saas/db';
import {
  acknowledgeCancel,
  beginExternalStep,
  checkpoint,
  claim,
  complete,
  confirmExternalStep,
  fail,
  getTask,
  heartbeat,
  LeaseLostError,
  lastProgress,
  loadCheckpoint,
  reconcileExternalStep,
  registerWorker,
  replay,
  requestCancel,
  resolveUnknownAsSucceeded,
  runLocalStep,
  sweep,
  UnknownOutcomeError,
} from '@saas/durable-tasks';
import type { Lease } from '@saas/durable-tasks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  effect,
  effectCount,
  enqueueIn,
  healthyWorker,
  LEASE_EXPIRY_MS,
  newOrgs,
  row,
  runtime,
  sleep,
  worker,
  uniqueKind,
  workerId,
} from './fixtures.js';

const K_F5_FAIR = uniqueKind('f5_fair');
const K_F5_PROBATION = uniqueKind('f5_probation');
const K_F5_CANCEL_QUEUED = uniqueKind('f5_cancel_queued');
const K_F5_DEADLINE = uniqueKind('f5_deadline');
let alpha: Org;
let beta: Org;
let w1: string;
let w2: string;

beforeAll(async () => {
  [alpha, beta] = await newOrgs();
  w1 = await healthyWorker('w1');
  w2 = await healthyWorker('w2');
});
afterAll(async () => {
  await runtime.end();
  await worker.end();
});

/** Claim exactly the given task (other tests' tasks may be due too). */
async function claimTask(workerName: string, taskId: string, kind = 'test.f5_task'): Promise<Lease> {
  for (let i = 0; i < 20; i++) {
    const leases = await claim(worker, { workerId: workerName, limit: 50, perWorkspaceLimit: 50, kinds: [kind] });
    const lease = leases.find((l) => l.taskId === taskId);
    for (const other of leases) if (other !== lease) await fail(worker, other, 'not this test', { retryable: false });
    if (lease) return lease;
    await sleep(100);
  }
  throw new Error(`task ${taskId} was not claimable`);
}

describe('enqueue and claim', () => {
  it('enqueue is idempotent per workspace, kind and key', async () => {
    const key = `same-${randomUUID()}`;
    const a = await enqueueIn(alpha, { idempotencyKey: key });
    const b = await enqueueIn(alpha, { idempotencyKey: key });
    expect(b).toBe(a);
    const c = await enqueueIn(beta, { idempotencyKey: key });
    expect(c).not.toBe(a);
  });

  it('rejects secrets in the payload', async () => {
    await expect(enqueueIn(alpha, { payload: { password: 'x' } })).rejects.toThrow(/looks like a secret/);
  });

  it('gives nothing to an unregistered or probationary worker (unknown health is not healthy)', async () => {
    const kind = K_F5_PROBATION;
    await enqueueIn(alpha, { kind });
    expect(await claim(worker, { workerId: workerId('ghost'), limit: 10, kinds: [kind] })).toEqual([]);
    const fresh = workerId('fresh');
    expect(await registerWorker(worker, fresh, 'zone-a')).toBe('in_therapy');
    expect(await claim(worker, { workerId: fresh, limit: 10, kinds: [kind] })).toEqual([]);
  });

  it('shares capacity fairly across workspaces', async () => {
    const kind = K_F5_FAIR;
    for (let i = 0; i < 3; i++) await enqueueIn(alpha, { kind });
    await enqueueIn(beta, { kind });
    const leases = await claim(worker, { workerId: w1, limit: 10, perWorkspaceLimit: 1, kinds: [kind] });
    expect(leases.map((l) => l.workspaceId).sort()).toEqual([alpha.workspaceId, beta.workspaceId].sort());
    for (const l of leases) await complete(worker, l);
  });
});

describe('happy path and fencing', () => {
  it('runs a step once, heartbeats progress and completes once', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    expect(lease.attempt).toBe(1);
    const step = await runLocalStep(runtime, lease, 'charge-local', (tx) => effect(tx, lease));
    expect(step.replayed).toBe(false);
    expect(await heartbeat(worker, lease, { done: 1 })).toEqual({ held: true, cancelRequested: false });
    expect(await lastProgress(worker, lease)).toEqual({ done: 1 });
    expect(await complete(worker, lease)).toBe(true);
    expect(await complete(worker, lease)).toBe(false);
    expect(await effectCount(alpha, id)).toBe(1);
    expect((await row(id)).status).toBe('succeeded');
  });

  it('recovers a crashed attempt on another worker without a duplicate effect', async () => {
    const id = await enqueueIn(alpha);
    const first = await claimTask(w1, id);
    await runLocalStep(runtime, first, 'effect', (tx) => effect(tx, first));
    // Crash: no heartbeat, no completion. One missed beat is not enough to lose the lease.
    await sleep(1_200);
    expect((await sweep(worker)).expired).toBeGreaterThanOrEqual(0);
    expect((await row(id)).status).toBe('running');
    await sleep(LEASE_EXPIRY_MS);
    await sweep(worker);
    const after = await row(id);
    expect(after.status).toBe('retry_wait');
    expect(after.fencing_token).toBe(first.fencingToken + 1);
    const second = await claimTask(w2, id);
    expect(second.attempt).toBe(2);
    expect(second.fencingToken).toBeGreaterThan(first.fencingToken);
    const again = await runLocalStep(runtime, second, 'effect', (tx) => effect(tx, second));
    expect(again.replayed).toBe(true);
    expect(await complete(worker, second)).toBe(true);
    expect(await effectCount(alpha, id)).toBe(1);
  });

  it('rejects every write of a stale holder after takeover (stale fencing token)', async () => {
    const id = await enqueueIn(alpha);
    const stale = await claimTask(w1, id);
    await sleep(LEASE_EXPIRY_MS);
    await sweep(worker);
    const fresh = await claimTask(w2, id);
    await expect(runLocalStep(runtime, stale, 'late', (tx) => effect(tx, stale))).rejects.toBeInstanceOf(
      LeaseLostError,
    );
    expect((await heartbeat(worker, stale)).held).toBe(false);
    expect(await complete(worker, stale)).toBe(false);
    expect(await fail(worker, stale, 'late')).toBeNull();
    // A forged token is rejected the same way.
    await expect(
      runLocalStep(runtime, { ...fresh, fencingToken: fresh.fencingToken + 1 }, 'forged', (tx) => effect(tx, fresh)),
    ).rejects.toBeInstanceOf(LeaseLostError);
    expect(await effectCount(alpha, id)).toBe(0);
    expect(await complete(worker, fresh)).toBe(true);
  });
});

describe('retry budget, dead letter and replay', () => {
  it('backs off on database time with jitter, then dead-letters after the last attempt', async () => {
    const id = await enqueueIn(alpha, { maxAttempts: 2, retryBaseMs: 1000, retryMaxMs: 10_000 });
    const a1 = await claimTask(w1, id);
    expect(await fail(worker, a1, 'boom')).toBe('retry_wait');
    const r1 = await row(id);
    expect(Number(r1.due_in_ms)).toBeGreaterThan(800);
    expect(Number(r1.due_in_ms)).toBeLessThanOrEqual(2000);
    await sleep(Number(r1.due_in_ms) + 100);
    const a2 = await claimTask(w1, id);
    expect(await fail(worker, a2, 'boom again')).toBe('dead');
    expect((await row(id)).status).toBe('dead');
    expect(await replay(worker, { workspaceId: alpha.workspaceId, taskId: id }, 'operator-1', 'fixed upstream')).toBe(
      true,
    );
    const a3 = await claimTask(w1, id);
    expect(a3.attempt).toBe(3);
    expect(await complete(worker, a3)).toBe(true);
  });

  it('fails permanent errors without retry', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    expect(await fail(worker, lease, 'validation', { retryable: false })).toBe('failed');
    expect(await replay(worker, { workspaceId: alpha.workspaceId, taskId: id }, 'op', 'no')).toBe(false);
  });
});

describe('external steps and unknown outcome', () => {
  it('never retries an unconfirmed external call blindly; reconciliation decides', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    const start = await beginExternalStep(runtime, lease, 'pay');
    expect(start).toEqual({ status: 'start', idempotencyKey: `${id}:pay` });
    // Crash after the call may or may not have happened.
    await sleep(LEASE_EXPIRY_MS);
    expect((await sweep(worker)).unknown).toBeGreaterThanOrEqual(1);
    expect((await row(id)).status).toBe('unknown_outcome');
    const ref = { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId, taskId: id };
    expect(await replay(worker, ref, 'operator-1', 'too early')).toBe(false);
    // The provider says the charge did not happen: reconcile, replay, call again.
    expect(await reconcileExternalStep(runtime, ref, 'pay', false)).toBe(true);
    expect(await replay(worker, ref, 'operator-1', 'provider shows no charge')).toBe(true);
    const retry = await claimTask(w2, id);
    expect((await beginExternalStep(runtime, retry, 'pay')).status).toBe('start');
    expect(await confirmExternalStep(runtime, retry, 'pay', { ok: true, result: { ref: 'p-1' } })).toBe(true);
    expect(await beginExternalStep(runtime, retry, 'pay')).toEqual({ status: 'confirmed', result: { ref: 'p-1' } });
    expect(await complete(worker, retry)).toBe(true);
  });

  it('closes an unknown outcome as succeeded when the effect happened', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    await beginExternalStep(runtime, lease, 'ship');
    expect(await fail(worker, lease, 'socket hang up')).toBe('unknown_outcome');
    const ref = { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId, taskId: id };
    expect(await reconcileExternalStep(runtime, ref, 'ship', true, { shipment: 's-1' })).toBe(true);
    expect(await resolveUnknownAsSucceeded(worker, ref, 'operator-1', 'carrier shows shipment s-1')).toBe(true);
    expect((await row(id)).status).toBe('succeeded');
  });

  it('a second start of a started step is an unknown outcome, not a second call', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    await beginExternalStep(runtime, lease, 'pay');
    await expect(beginExternalStep(runtime, lease, 'pay')).rejects.toBeInstanceOf(UnknownOutcomeError);
    await fail(worker, lease, 'x');
  });
});

describe('cancellation', () => {
  it('cancels a queued task at the next sweep', async () => {
    const id = await enqueueIn(alpha, { kind: K_F5_CANCEL_QUEUED });
    const ok = await withContext(runtime, { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId }, (tx) =>
      requestCancel(tx, id),
    );
    expect(ok).toBe(true);
    await sweep(worker);
    expect((await row(id)).status).toBe('cancelled');
  });

  it('tells a running task through its heartbeat, then the worker acknowledges', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    await withContext(runtime, { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId }, (tx) =>
      requestCancel(tx, id),
    );
    expect(await heartbeat(worker, lease)).toEqual({ held: true, cancelRequested: true });
    expect(await acknowledgeCancel(worker, lease)).toBe(true);
    expect((await row(id)).status).toBe('cancelled');
  });

  it('fails a queued task past its deadline', async () => {
    const id = await enqueueIn(alpha, { kind: K_F5_DEADLINE, deadlineSeconds: 1 });
    await sleep(1_200);
    await sweep(worker);
    expect(await row(id)).toMatchObject({ status: 'failed', last_error: 'deadline exceeded' });
  });
});

describe('checkpoints', () => {
  it('stores versioned, verified checkpoints and resumes from the latest', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    expect(await checkpoint(runtime, lease, 1, { step: 1 })).toBe(1);
    expect(await checkpoint(runtime, lease, 1, { step: 2, cursor: 'c-2' })).toBe(2);
    expect(await loadCheckpoint(runtime, lease)).toEqual({
      version: 2,
      schemaVersion: 1,
      state: { step: 2, cursor: 'c-2' },
    });
    await expect(checkpoint(runtime, lease, 1, { apiToken: 'x' })).rejects.toThrow(/looks like a secret/);
    await complete(worker, lease);
    await expect(checkpoint(runtime, lease, 1, { step: 3 })).rejects.toBeInstanceOf(LeaseLostError);
  });
});

describe('tenant isolation', () => {
  it('another workspace cannot read, cancel or write effects for a task', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    const asBeta = { tenantId: beta.tenantId, workspaceId: beta.workspaceId };
    expect(await withContext(runtime, asBeta, (tx) => getTask(tx, id))).toBeNull();
    expect(await withContext(runtime, asBeta, (tx) => requestCancel(tx, id))).toBe(false);
    // A lease carried into the other workspace's context finds no task under RLS.
    await expect(
      runLocalStep(runtime, { ...lease, ...asBeta }, 'cross', (tx) => effect(tx, lease)),
    ).rejects.toBeInstanceOf(LeaseLostError);
    await expect(
      withContext(runtime, asBeta, (tx) =>
        tx.query(`SELECT count(*) FROM app.durable_task_steps WHERE task_id = $1`, [id]),
      ).then((r) => Number(r.rows[0]?.count)),
    ).resolves.toBe(0);
    await complete(worker, lease);
  });

  it('the API role cannot change lifecycle state and nobody can rewrite history', async () => {
    const id = await enqueueIn(alpha);
    const ctx = { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId };
    await expect(
      withContext(runtime, ctx, (tx) =>
        tx.query(`UPDATE app.durable_tasks SET status = 'succeeded' WHERE id = $1`, [id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withContext(runtime, ctx, (tx) => tx.query(`DELETE FROM app.durable_tasks WHERE id = $1`, [id])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withContext(worker, {}, (tx) =>
        tx.query(`UPDATE app.durable_task_transitions SET reason = 'x' WHERE task_id = $1`, [id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withContext(worker, {}, (tx) => tx.query(`UPDATE app.durable_tasks SET payload = '{}' WHERE id = $1`, [id])),
    ).rejects.toThrow(/permission denied/);
  });

  it('records every transition', async () => {
    const id = await enqueueIn(alpha);
    const lease = await claimTask(w1, id);
    await complete(worker, lease);
    const r = await withContext(runtime, { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId }, (tx) =>
      tx.query<{ to_status: string }>(
        `SELECT to_status FROM app.durable_task_transitions WHERE task_id = $1 ORDER BY id`,
        [id],
      ),
    );
    expect(r.rows.map((x) => x.to_status)).toEqual(['queued', 'running', 'succeeded']);
  });
});
