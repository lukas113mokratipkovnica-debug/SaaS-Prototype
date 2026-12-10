import type { Pool } from '@saas/db';
import { dispatchBatch, type DispatchResult, type EventHandler, type RetryPolicy } from '@saas/events';

/**
 * Outbox dispatcher loop (ADR-0016). Runs as app_worker: it claims committed events with a lease,
 * delivers them to registered handlers and marks them published or schedules a retry. Delivery is
 * at least once; handlers make their effects idempotent with `processOnce`. F1 registers no
 * handlers, so events are published as delivered to nobody.
 */

export interface WorkerOptions {
  pool: Pool;
  handlers?: ReadonlyMap<string, readonly EventHandler[]>;
  /** Pause after an empty or failed poll. */
  idleMs?: number;
  batchSize?: number;
  leaseMs?: number;
  retry?: RetryPolicy;
  signal: AbortSignal;
  onBatch?: (result: DispatchResult) => void;
  onError?: (error: unknown) => void;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Poll until `signal` aborts; a batch in flight finishes before the loop returns. */
export async function runWorker(options: WorkerOptions): Promise<void> {
  const handlers = options.handlers ?? new Map<string, readonly EventHandler[]>();
  const idleMs = options.idleMs ?? 1_000;
  while (!options.signal.aborted) {
    let claimed = 0;
    try {
      const result = await dispatchBatch(options.pool, handlers, {
        limit: options.batchSize ?? 50,
        leaseMs: options.leaseMs ?? 30_000,
        ...(options.retry === undefined ? {} : { retry: options.retry }),
      });
      claimed = result.claimed;
      if (claimed > 0) options.onBatch?.(result);
    } catch (error) {
      options.onError?.(error);
    }
    // Drain without pausing while there is work; back off when idle or after an error.
    if (claimed === 0) await sleep(idleMs, options.signal);
  }
}
export * from './intake.js';
export * from './metrics.js';
export * from './tasks.js';
