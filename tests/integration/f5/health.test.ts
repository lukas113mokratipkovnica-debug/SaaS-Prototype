// F5-03 / F5-04 worker health, supervision and quarantine against a real PostgreSQL.
// SYNTHETIC TEST DATA ONLY.
import { withContext } from '@saas/db';
import {
  claim,
  evaluateWorker,
  HealthTransitionDeniedError,
  quarantineWorker,
  reclaimSilentWorkers,
  registerWorker,
  releaseQuarantine,
  runLocalStep,
  LeaseLostError,
  workerHeartbeat,
} from '@saas/durable-tasks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  effect,
  enqueueIn,
  FAILING,
  GOOD,
  healthyWorker,
  newOrgs,
  POOR,
  row,
  runtime,
  worker,
  uniqueKind,
  workerId,
} from './fixtures.js';

const K_F5_THERAPY = uniqueKind('f5_therapy');
const K_F5_RISK = uniqueKind('f5_risk');
const K_F5_QUARANTINE = uniqueKind('f5_quarantine');
const K_F5_RECLAIM = uniqueKind('f5_reclaim');
let alpha: Org;
beforeAll(async () => {
  [alpha] = await newOrgs();
});
afterAll(async () => {
  await runtime.end();
  await worker.end();
});

async function node(id: string) {
  return withContext(worker, {}, async (tx) => {
    const r = await tx.query<{ state: string; quarantined_by: string | null; missed_sweeps: number }>(
      `SELECT state, quarantined_by, missed_sweeps FROM app.worker_nodes WHERE id = $1`,
      [id],
    );
    return r.rows[0];
  });
}

async function openIncidents(workerName: string) {
  return withContext(worker, {}, async (tx) => {
    const r = await tx.query<{ severity: string; dedup_key: string }>(
      `SELECT severity, dedup_key FROM app.incidents WHERE status = 'open' AND labels->>'worker' = $1`,
      [workerName],
    );
    return r.rows;
  });
}

describe('probation and hysteresis', () => {
  it('a new worker becomes healthy only after a sustained good signal', async () => {
    const id = workerId('probation');
    await registerWorker(worker, id, 'zone-a');
    expect((await evaluateWorker(worker, id, { ...GOOD, samples: 3 })).reasons).toEqual([
      'not enough samples: health unknown',
    ]);
    expect((await evaluateWorker(worker, id, GOOD)).changed).toBe(false);
    expect((await evaluateWorker(worker, id, GOOD)).changed).toBe(false);
    expect(await evaluateWorker(worker, id, GOOD)).toMatchObject({ from: 'in_therapy', to: 'healthy', changed: true });
  });

  it('one bad evaluation does not degrade; three do; a degraded worker runs low-risk tasks only', async () => {
    const id = await healthyWorker('degrade');
    expect((await evaluateWorker(worker, id, POOR)).changed).toBe(false);
    expect((await evaluateWorker(worker, id, GOOD)).changed).toBe(false);
    for (let i = 0; i < 2; i++) await evaluateWorker(worker, id, POOR);
    expect(await evaluateWorker(worker, id, POOR)).toMatchObject({ to: 'degraded', changed: true });
    const kind = K_F5_RISK;
    const high = await enqueueIn(alpha, { kind, risk: 'high' });
    const low = await enqueueIn(alpha, { kind, risk: 'low' });
    const leases = await claim(worker, { workerId: id, limit: 10, perWorkspaceLimit: 10, kinds: [kind] });
    expect(leases.map((l) => l.taskId)).toEqual([low]);
    expect((await row(high)).status).toBe('queued');
    // Recovery waits for the cooldown (default 300 s), however good the signal.
    for (let i = 0; i < 3; i++) await evaluateWorker(worker, id, GOOD);
    expect((await node(id))?.state).toBe('degraded');
  });
});

describe('containment', () => {
  it('therapy revokes the leases a failing worker holds', async () => {
    const id = await healthyWorker('therapy');
    const task = await enqueueIn(alpha, { kind: K_F5_THERAPY });
    const [lease] = await claim(worker, { workerId: id, limit: 1, kinds: [K_F5_THERAPY] });
    expect(lease?.taskId).toBe(task);
    for (let i = 0; i < 3; i++) await evaluateWorker(worker, id, FAILING);
    expect((await node(id))?.state).toBe('in_therapy');
    const after = await row(task);
    expect(after).toMatchObject({ status: 'retry_wait', lease_owner: null, attempt: 1 });
    if (!lease) throw new Error('no lease');
    await expect(runLocalStep(runtime, lease, 'late', (tx) => effect(tx, lease))).rejects.toBeInstanceOf(
      LeaseLostError,
    );
    expect(await claim(worker, { workerId: id, limit: 1, kinds: [K_F5_THERAPY] })).toEqual([]);
  });

  it('quarantine revokes leases, opens a critical incident and needs an independent release', async () => {
    const id = await healthyWorker('quarantine');
    const task = await enqueueIn(alpha, { kind: K_F5_QUARANTINE });
    await claim(worker, { workerId: id, limit: 1, kinds: [K_F5_QUARANTINE] });
    await quarantineWorker(worker, id, 'security-officer-a', 'credential leak suspected');
    expect(await node(id)).toMatchObject({ state: 'quarantined', quarantined_by: 'security-officer-a' });
    expect((await row(task)).status).toBe('retry_wait');
    expect(await openIncidents(id)).toEqual([{ severity: 'critical', dedup_key: `supervisor:${id}:quarantined` }]);
    expect((await evaluateWorker(worker, id, GOOD)).changed).toBe(false);
    await expect(releaseQuarantine(worker, id, 'security-officer-a', 'self review')).rejects.toBeInstanceOf(
      HealthTransitionDeniedError,
    );
    await expect(releaseQuarantine(worker, id, 'supervisor', 'auto')).rejects.toBeInstanceOf(
      HealthTransitionDeniedError,
    );
    await releaseQuarantine(worker, id, 'security-officer-b', 'keys rotated, image verified');
    expect(await node(id)).toMatchObject({ state: 'in_therapy', quarantined_by: null });
  });

  it('retires a worker whose recoveries exceed the budget (restart storm)', async () => {
    const id = workerId('storm');
    await registerWorker(worker, id, 'zone-b');
    const t = {
      minSamples: 20,
      degradeBelow: 0.7,
      therapyBelow: 0.4,
      recoverAt: 0.85,
      requiredStreak: 1,
      cooldownSeconds: 0,
      maxRecoveries: 1,
      recoveryWindowSeconds: 3600,
    };
    expect((await evaluateWorker(worker, id, GOOD, t)).to).toBe('healthy');
    expect((await evaluateWorker(worker, id, FAILING, t)).to).toBe('in_therapy');
    expect((await evaluateWorker(worker, id, GOOD, t)).to).toBe('dead');
    expect(await registerWorker(worker, id, 'zone-b')).toBe('dead');
    expect(await workerHeartbeat(worker, id)).toBe(false);
  });
});

describe('reclaimer', () => {
  it('marks a silent worker first and declares it dead on a later sweep; a heartbeat clears the mark', async () => {
    const silent = await healthyWorker('silent');
    const flaky = await healthyWorker('flaky');
    const task = await enqueueIn(alpha, { kind: K_F5_RECLAIM });
    await claim(worker, { workerId: silent, limit: 1, kinds: [K_F5_RECLAIM] });
    await new Promise((r) => setTimeout(r, 1_200));
    await reclaimSilentWorkers(worker, { graceSeconds: 1 });
    expect((await node(silent))?.missed_sweeps).toBe(1);
    expect((await node(silent))?.state).toBe('healthy');
    await workerHeartbeat(worker, flaky);
    await reclaimSilentWorkers(worker, { graceSeconds: 1 });
    expect((await node(silent))?.state).toBe('dead');
    expect((await node(flaky))?.state).toBe('healthy');
    expect((await row(task)).status).toBe('retry_wait');
    expect(await openIncidents(silent)).toHaveLength(1);
  });
});

describe('isolation of platform tables', () => {
  it('the API role cannot read worker health or incidents', async () => {
    await expect(withContext(runtime, {}, (tx) => tx.query(`SELECT 1 FROM app.worker_nodes`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(withContext(runtime, {}, (tx) => tx.query(`SELECT 1 FROM app.incidents`))).rejects.toThrow(
      /permission denied/,
    );
  });
});
