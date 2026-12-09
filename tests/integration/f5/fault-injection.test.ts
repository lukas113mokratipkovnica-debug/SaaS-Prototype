// F5-06 failure injection: database connection loss and network latency between the application
// and PostgreSQL, through a local TCP fault proxy. Never run against production.
// SYNTHETIC TEST DATA ONLY.
import { createPool } from '@saas/db';
import type { Lease } from '@saas/durable-tasks';
import { claim, complete, heartbeat, LeaseLostError, runLocalStep, sweep } from '@saas/durable-tasks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FaultProxy, viaProxy } from './fault-proxy.js';
import type { Org } from './fixtures.js';
import {
  effect,
  effectCount,
  enqueueIn,
  healthyWorker,
  LEASE_EXPIRY_MS,
  newOrgs,
  requireEnv,
  row,
  runtime,
  sleep,
  uniqueKind,
  worker,
} from './fixtures.js';

const K_F5_LATENCY = uniqueKind('f5_latency');
const K_F5_PARTITION = uniqueKind('f5_partition');
const K_F5_CUT = uniqueKind('f5_cut');
let alpha: Org;
let w: string;
const runtimeProxy = new FaultProxy('127.0.0.1', Number(new URL(requireEnv('DATABASE_URL')).port || 5432));
const workerProxy = new FaultProxy('127.0.0.1', Number(new URL(requireEnv('DATABASE_WORKER_URL')).port || 5432));
let flakyRuntime: ReturnType<typeof createPool>;
let flakyWorker: ReturnType<typeof createPool>;

beforeAll(async () => {
  [alpha] = await newOrgs();
  w = await healthyWorker('faults');
  flakyRuntime = createPool(viaProxy(requireEnv('DATABASE_URL'), await runtimeProxy.start()), { max: 2 });
  flakyWorker = createPool(viaProxy(requireEnv('DATABASE_WORKER_URL'), await workerProxy.start()), { max: 2 });
  // A client cut while checked out between queries emits 'error' with no listener in
  // packages/db (finding F5-N1, reported to its owner); absorb it here so the test sees the
  // query rejection, which is what the code under test handles.
  for (const pool of [flakyRuntime, flakyWorker]) pool.on('connect', (client) => client.on('error', () => undefined));
});
afterAll(async () => {
  await flakyRuntime.end().catch(() => undefined);
  await flakyWorker.end().catch(() => undefined);
  await runtimeProxy.stop();
  await workerProxy.stop();
  await runtime.end();
  await worker.end();
});

async function claimOne(kind: string): Promise<Lease> {
  const [lease] = await claim(worker, { workerId: w, limit: 1, kinds: [kind] });
  if (!lease) throw new Error('nothing claimed');
  return lease;
}

describe('database connection loss', () => {
  it('a connection cut inside the effect transaction leaves no effect and no receipt; the retry runs it once', async () => {
    const kind = K_F5_CUT;
    const id = await enqueueIn(alpha, { kind, heartbeatSeconds: 10 });
    const lease = await claimOne(kind);
    await expect(
      runLocalStep(flakyRuntime, lease, 'write', async (tx) => {
        const r = await effect(tx, lease);
        runtimeProxy.cutAll(); // the COMMIT never arrives
        return r;
      }),
    ).rejects.toThrow();
    expect(await effectCount(alpha, id)).toBe(0);
    const ok = await runLocalStep(runtime, lease, 'write', (tx) => effect(tx, lease));
    expect(ok.replayed).toBe(false);
    expect(await effectCount(alpha, id)).toBe(1);
    expect(await complete(worker, lease)).toBe(true);
  });

  it('a worker cut off from the database loses its lease; the task moves on without it', async () => {
    const kind = K_F5_PARTITION;
    const id = await enqueueIn(alpha, { kind });
    const [lease] = await claim(flakyWorker, { workerId: w, limit: 1, kinds: [kind] });
    if (!lease) throw new Error('nothing claimed');
    workerProxy.enabled = false;
    workerProxy.cutAll();
    await expect(heartbeat(flakyWorker, lease)).rejects.toThrow();
    await sleep(LEASE_EXPIRY_MS);
    await sweep(worker);
    workerProxy.enabled = true;
    expect((await heartbeat(flakyWorker, lease)).held).toBe(false);
    expect((await row(id)).status).toBe('retry_wait');
  });

  it('the pool recovers by itself once the database is reachable again', async () => {
    runtimeProxy.enabled = false;
    runtimeProxy.cutAll();
    await expect(flakyRuntime.query('SELECT 1')).rejects.toThrow();
    runtimeProxy.enabled = true;
    await expect(flakyRuntime.query('SELECT 1 AS ok')).resolves.toMatchObject({ rows: [{ ok: 1 }] });
  });
});

describe('latency', () => {
  it('an effect delayed past lease expiry is fenced out, even though the worker never noticed', async () => {
    const kind = K_F5_LATENCY;
    const id = await enqueueIn(alpha, { kind });
    const lease = await claimOne(kind);
    runtimeProxy.latencyMs = LEASE_EXPIRY_MS;
    try {
      await expect(runLocalStep(flakyRuntime, lease, 'slow', (tx) => effect(tx, lease))).rejects.toBeInstanceOf(
        LeaseLostError,
      );
    } finally {
      runtimeProxy.latencyMs = 0;
    }
    expect(await effectCount(alpha, id)).toBe(0);
    await sweep(worker);
    expect((await row(id)).status).toBe('retry_wait');
  });
});
