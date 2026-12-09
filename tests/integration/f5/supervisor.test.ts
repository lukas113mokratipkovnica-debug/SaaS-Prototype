// F5 supervision and the durable task worker against a real PostgreSQL: measured health signals,
// unavailable metrics, recovery probes, SLA incidents, capacity samples, and the worker loop
// (complete, retry, permanent failure, cancellation, lost lease, drain on shutdown).
// SYNTHETIC TEST DATA ONLY.
import { withContext } from '@saas/db';
import type { Lease } from '@saas/durable-tasks';
import {
  claim,
  collectWorkerSignals,
  complete,
  fail,
  healthScore,
  recordProbe,
  registerWorker,
  requestCancel,
  revokeWorkerLeases,
  runLocalStep,
  superviseOnce,
  workerHeartbeat,
  workerState,
} from '@saas/durable-tasks';
import type { TaskHandler, TaskWorkerEvent } from '@saas/worker';
import { PermanentTaskError, runTaskWorker } from '@saas/worker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  effect,
  effectCount,
  enqueueIn,
  GOOD,
  healthyWorker,
  newOrgs,
  row,
  runtime,
  sleep,
  uniqueKind,
  worker,
  workerId,
} from './fixtures.js';

let alpha: Org;

beforeAll(async () => {
  [alpha] = await newOrgs();
});
afterAll(async () => {
  await runtime.end();
  await worker.end();
});

const FAST = {
  graceSeconds: 3600,
  queueAgeAlertSeconds: 3600,
  thresholds: {
    minSamples: 3,
    degradeBelow: 0.7,
    therapyBelow: 0.4,
    recoverAt: 0.85,
    requiredStreak: 2,
    cooldownSeconds: 0,
    maxRecoveries: 3,
    recoveryWindowSeconds: 3600,
  },
};

async function until(check: () => Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not reached in time');
    await sleep(100);
  }
}

describe('health score with unavailable metrics', () => {
  it('leaves a missing metric out instead of counting it as good', () => {
    // Pressure 0.9 measured lowers the score; unmeasured it is left out, not treated as 0.
    const measured = healthScore({ ...GOOD, resourcePressure: 0.9 });
    const unmeasured = healthScore({ ...GOOD, resourcePressure: 0, unavailable: ['pressure'] });
    expect(measured).toBeLessThan(1);
    expect(unmeasured).toBe(1);
    // Without a success measurement the health is unknown.
    expect(healthScore({ ...GOOD, unavailable: ['success'] })).toBeNull();
  });
});

describe('collected worker signals', () => {
  it('measures success and latency from task outcomes and marks missing pressure unavailable', async () => {
    const kind = uniqueKind('f5_signals');
    const w = await healthyWorker('signals');
    for (let i = 0; i < 4; i++) await enqueueIn(alpha, { kind, maxAttempts: 3 });
    const leases = await claim(worker, { workerId: w, limit: 4, perWorkspaceLimit: 10, kinds: [kind] });
    expect(leases).toHaveLength(4);
    for (const [i, lease] of leases.entries()) {
      if (i < 3) expect(await complete(worker, lease)).toBe(true);
      else expect(await fail(worker, lease, 'Error')).toBe('retry_wait');
    }
    const signals = await collectWorkerSignals(worker, w);
    expect(signals.samples).toBe(4);
    expect(signals.successRate).toBe(0.75);
    expect(signals.unavailable).toContain('pressure');
    expect(signals.unavailable).toContain('validation');

    expect(await workerHeartbeat(worker, w, 0.42)).toBe(true);
    const withPressure = await collectWorkerSignals(worker, w);
    expect(withPressure.unavailable).not.toContain('pressure');
    expect(withPressure.resourcePressure).toBe(0.42);
  });
});

describe('recovery validation with probes', () => {
  it('a new worker leaves probation only after sustained good probes', async () => {
    const w = workerId('probation');
    expect(await registerWorker(worker, w, 'zone-a')).toBe('in_therapy');
    // Failing probes keep it in therapy.
    for (let i = 0; i < 3; i++) await recordProbe(worker, w, false, 5);
    await superviseOnce(worker, FAST);
    expect(await workerState(worker, w)).toBe('in_therapy');

    const good = workerId('probation-good');
    await registerWorker(worker, good, 'zone-a');
    for (let i = 0; i < 5; i++) await recordProbe(worker, good, true, 5);
    await superviseOnce(worker, FAST);
    expect(await workerState(worker, good)).toBe('in_therapy'); // one good evaluation is not enough
    await superviseOnce(worker, FAST);
    expect(await workerState(worker, good)).toBe('healthy');
  });
});

describe('SLA incidents and capacity samples', () => {
  it('opens an incident for an old queue, resolves it when the queue drains, and records samples', async () => {
    const kind = uniqueKind('f5_sla');
    const id = await enqueueIn(alpha, { kind });
    await sleep(1_500);
    const tick = await superviseOnce(worker, { ...FAST, queueAgeAlertSeconds: 1 });
    expect(tick.sla.queues.find((q) => q.kind === kind)?.queued).toBe(1);
    const key = `supervisor:queue_age:${kind}`;
    const open = () =>
      withContext(worker, {}, async (tx) => {
        const r = await tx.query<{ status: string }>(
          `SELECT status FROM app.incidents WHERE dedup_key = $1 ORDER BY first_seen_at DESC LIMIT 1`,
          [key],
        );
        return r.rows[0]?.status ?? null;
      });
    expect(await open()).toBe('open');

    const w = await healthyWorker('sla');
    const [lease] = await claim(worker, { workerId: w, limit: 1, kinds: [kind] });
    expect(lease?.taskId).toBe(id);
    await complete(worker, lease as Lease);
    await superviseOnce(worker, { ...FAST, queueAgeAlertSeconds: 1 });
    expect(await open()).toBe('resolved');

    const samples = await withContext(worker, {}, async (tx) => {
      const r = await tx.query<{ metric: string; measured: boolean; value: number | null }>(
        `SELECT metric, measured, value FROM app.capacity_samples
          WHERE sampled_at > now() - interval '1 minute' AND metric IN ('gpu_utilization', 'dead_letter_tasks')
          ORDER BY id DESC LIMIT 2`,
      );
      return r.rows;
    });
    expect(samples.find((s) => s.metric === 'gpu_utilization')).toMatchObject({ measured: false, value: null });
    expect(samples.find((s) => s.metric === 'dead_letter_tasks')?.measured).toBe(true);
  });

  it('capacity samples are append-only and the runtime role cannot read them', async () => {
    await expect(
      withContext(worker, {}, (tx) =>
        tx.query(`UPDATE app.capacity_samples SET value = 0 WHERE id = (SELECT max(id) FROM app.capacity_samples)`),
      ),
    ).rejects.toThrow();
    await expect(
      withContext(runtime, {}, (tx) => tx.query(`SELECT 1 FROM app.capacity_samples LIMIT 1`)),
    ).rejects.toThrow(/permission denied/);
    await expect(withContext(runtime, {}, (tx) => tx.query(`SELECT 1 FROM app.worker_probes LIMIT 1`))).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('durable task worker loop', () => {
  async function runWorkerFor(
    handlers: Map<string, TaskHandler>,
    stopWhen: () => Promise<boolean>,
  ): Promise<TaskWorkerEvent[]> {
    const events: TaskWorkerEvent[] = [];
    const id = await healthyWorker('loop');
    const controller = new AbortController();
    const done = runTaskWorker({
      worker,
      runtime,
      workerId: id,
      zone: 'zone-a',
      handlers,
      signal: controller.signal,
      idleMs: 100,
      perWorkspaceLimit: 10,
      onEvent: (e) => events.push(e),
    });
    try {
      await until(stopWhen);
    } finally {
      controller.abort();
      await done;
    }
    return events;
  }

  it('completes, retries and permanently fails tasks by handler outcome', async () => {
    const ok = uniqueKind('f5_loop_ok');
    const flaky = uniqueKind('f5_loop_flaky');
    const bad = uniqueKind('f5_loop_bad');
    const okId = await enqueueIn(alpha, { kind: ok });
    const flakyId = await enqueueIn(alpha, { kind: flaky, maxAttempts: 3 });
    const badId = await enqueueIn(alpha, { kind: bad, maxAttempts: 3 });
    let flakyRuns = 0;
    const handlers = new Map<string, TaskHandler>([
      [
        ok,
        async ({ lease, runtime: pool }) => {
          await runLocalStep(pool, lease, 'effect', (tx) => effect(tx, lease));
        },
      ],
      [
        flaky,
        async () => {
          flakyRuns += 1;
          if (flakyRuns === 1) throw new Error('transient');
        },
      ],
      [
        bad,
        async () => {
          throw new PermanentTaskError('invalid_input');
        },
      ],
    ]);
    await runWorkerFor(handlers, async () => {
      const [a, b, c] = await Promise.all([row(okId), row(flakyId), row(badId)]);
      return a.status === 'succeeded' && b.status === 'succeeded' && c.status === 'failed';
    });
    expect(await effectCount(alpha, okId)).toBe(1);
    expect(flakyRuns).toBe(2);
    expect((await row(flakyId)).attempt).toBe(2);
    expect(await row(badId)).toMatchObject({
      status: 'failed',
      attempt: 1,
      last_error: 'PermanentTaskError: invalid_input',
    });
  });

  it('a cancellation reaches the running handler and is acknowledged', async () => {
    const kind = uniqueKind('f5_loop_cancel');
    const id = await enqueueIn(alpha, { kind });
    let sawAbort = false;
    const handlers = new Map<string, TaskHandler>([
      [
        kind,
        async ({ signal }) => {
          await withContext(runtime, { tenantId: alpha.tenantId, workspaceId: alpha.workspaceId }, (tx) =>
            requestCancel(tx, id),
          );
          while (!signal.aborted) await sleep(50);
          sawAbort = signal.reason === 'cancel_requested';
        },
      ],
    ]);
    await runWorkerFor(handlers, async () => (await row(id)).status === 'cancelled');
    expect(sawAbort).toBe(true);
  });

  it('a revoked lease aborts the handler and the stale attempt cannot complete', async () => {
    const kind = uniqueKind('f5_loop_revoke');
    const id = await enqueueIn(alpha, { kind });
    const reasons: unknown[] = [];
    const handlers = new Map<string, TaskHandler>([
      [
        kind,
        async ({ lease, signal }) => {
          if (lease.attempt > 1) {
            reasons.push('second attempt');
            return; // the re-queued task succeeds on its next attempt
          }
          await withContext(worker, {}, (tx) => revokeWorkerLeases(tx, lease.workerId, 'test', 'revoked in test'));
          while (!signal.aborted) await sleep(50);
          reasons.push(signal.reason);
        },
      ],
    ]);
    const events = await runWorkerFor(
      handlers,
      async () => reasons.includes('lease_lost') && (await row(id)).status === 'succeeded',
    );
    // The stale attempt learns of the loss on its next heartbeat and never settles the task; the
    // revocation did not use up an attempt, so the re-queued task finished on attempt 2 with a new
    // fencing token (possibly before the stale attempt noticed: fencing, not timing, keeps it safe).
    expect(reasons).toContain('lease_lost');
    expect(reasons).toContain('second attempt');
    expect(events.some((e) => e.type === 'lease_lost' && e.taskId === id)).toBe(true);
    expect(events.filter((e) => e.type === 'completed' && e.taskId === id)).toHaveLength(1);
    expect(await row(id)).toMatchObject({ status: 'succeeded', attempt: 2, lease_owner: null });
  });

  it('shutdown drains the attempt in flight before the loop returns', async () => {
    const kind = uniqueKind('f5_loop_drain');
    const id = await enqueueIn(alpha, { kind });
    let started = false;
    const handlers = new Map<string, TaskHandler>([
      [
        kind,
        async () => {
          started = true;
          await sleep(600); // finishes after shutdown was requested
        },
      ],
    ]);
    await runWorkerFor(handlers, async () => started);
    expect((await row(id)).status).toBe('succeeded');
  });
});
