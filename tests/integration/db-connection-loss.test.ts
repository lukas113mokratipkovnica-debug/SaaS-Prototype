// RR-1 (CL-0035): a checked-out client whose connection drops while a transaction waits between
// two queries must not crash the process. `withContext` has to own the client's 'error' event for
// as long as it holds the client, reject the transaction, and destroy the client instead of
// returning it to the pool. SYNTHETIC TEST DATA ONLY; never run against production.
import { createPool, withContext } from '@saas/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FaultProxy, viaProxy } from './f5/fault-proxy.js';
import { requireEnv, sleep } from './f5/fixtures.js';

const proxy = new FaultProxy('127.0.0.1', Number(new URL(requireEnv('DATABASE_URL')).port || 5432));
let pool: ReturnType<typeof createPool>;
const uncaught: unknown[] = [];
const onUncaught = (error: unknown) => {
  uncaught.push(error);
};

beforeAll(async () => {
  pool = createPool(viaProxy(requireEnv('DATABASE_URL'), await proxy.start()), { max: 1 });
});
afterAll(async () => {
  await pool.end().catch(() => undefined);
  await proxy.stop();
});
beforeEach(() => {
  uncaught.length = 0;
  process.on('uncaughtException', onUncaught);
});
afterEach(() => {
  process.off('uncaughtException', onUncaught);
});

describe('withContext and a lost connection (RR-1)', () => {
  it('rejects the transaction instead of crashing when the connection drops between queries', async () => {
    const run = withContext(pool, {}, async (tx) => {
      await tx.query('SELECT 1');
      proxy.cutAll();
      // Idle between queries: the socket closes while nothing is waiting on a query.
      await sleep(200);
      await tx.query('SELECT 1');
    });
    await expect(run).rejects.toThrow();
    expect(uncaught).toEqual([]);
  });

  it('destroys the broken client, so the next transaction gets a working connection', async () => {
    await expect(
      withContext(pool, {}, async (tx) => {
        await tx.query('SELECT 1');
        proxy.cutAll();
        await sleep(200);
        await tx.query('SELECT 1');
      }),
    ).rejects.toThrow();
    expect(pool.totalCount).toBe(0);
    const r = await withContext(pool, {}, (tx) => tx.query<{ one: number }>('SELECT 1 AS one'));
    expect(r.rows[0]?.one).toBe(1);
    expect(uncaught).toEqual([]);
  });

  it('leaves no extra error listeners on a client that goes back to the pool', async () => {
    const before = await pool.connect();
    const count = before.listenerCount('error');
    before.release();
    for (let i = 0; i < 5; i++) await withContext(pool, {}, (tx) => tx.query('SELECT 1'));
    await expect(withContext(pool, {}, () => Promise.reject(new Error('app error')))).rejects.toThrow('app error');
    const after = await pool.connect();
    try {
      expect(after).toBe(before);
      expect(after.listenerCount('error')).toBe(count);
    } finally {
      after.release();
    }
  });
});
