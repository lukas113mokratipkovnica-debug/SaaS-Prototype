// RR-1: a database connection lost while a transaction holds a checked-out client must reject
// that transaction, never crash the process, and leave the pool usable.
// Local fault proxy only. Never run against production.
import { createPool, withContext } from '@saas/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FaultProxy, viaProxy } from './f5/fault-proxy.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required for integration tests');

const proxy = new FaultProxy('127.0.0.1', Number(new URL(url).port || 5432));
let pool: ReturnType<typeof createPool>;
const uncaught: unknown[] = [];
const onUncaught = (error: unknown): void => {
  uncaught.push(error);
};

beforeAll(async () => {
  // Deliberately no test-side client 'error' listener: the code under test must handle it.
  pool = createPool(viaProxy(url, await proxy.start()), { max: 1 });
  process.on('uncaughtException', onUncaught);
});

afterAll(async () => {
  process.off('uncaughtException', onUncaught);
  await pool.end().catch(() => undefined);
  await proxy.stop();
});

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('connection loss inside withContext (RR-1)', () => {
  it('rejects the transaction, does not crash the process, and the pool serves the next one', async () => {
    await expect(
      withContext(pool, {}, async (tx) => {
        await tx.query('SELECT 1');
        proxy.cutAll(); // the socket drops while the client is checked out and idle
        await pause(300); // let the driver observe the loss before the next query
        await tx.query('SELECT 1');
      }),
    ).rejects.toThrow();

    await pause(100);
    expect(uncaught).toEqual([]);

    const next = await withContext(pool, {}, async (tx) => {
      const r = await tx.query<{ ok: number }>('SELECT 1 AS ok');
      return r.rows[0]?.ok;
    });
    expect(next).toBe(1);
  });
});
