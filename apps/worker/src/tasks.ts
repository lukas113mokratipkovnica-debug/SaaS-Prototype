import { performance } from 'node:perf_hooks';
import { getHeapStatistics } from 'node:v8';
import type { Pool } from '@saas/db';
import { withContext } from '@saas/db';
import type { Lease, SupervisorOptions, SupervisorTick } from '@saas/durable-tasks';
import {
  DEFAULT_SUPERVISOR_OPTIONS,
  acknowledgeCancel,
  claim,
  complete,
  fail,
  heartbeat,
  recordProbe,
  registerWorker,
  superviseOnce,
  workerHeartbeat,
  workerState,
} from '@saas/durable-tasks';

/**
 * Durable task worker (F5). Claims tasks for the kinds it has handlers for, keeps each lease alive
 * with heartbeats on database time, and settles each attempt: complete, fail (retry with backoff,
 * dead letter, or unknown outcome, decided by the database), or acknowledge a cancellation.
 *
 * - The worker runs as app_worker for the task lifecycle; handlers do their business work through
 *   the runtime pool, fenced by `runLocalStep` / `lockFenced` from `@saas/durable-tasks`.
 * - A lost lease aborts the handler's signal at once and the attempt is not settled by this worker:
 *   the fencing token already moved on, so nothing it would write is accepted.
 * - While the worker is in therapy (probation, or after a failure) it claims nothing and proves
 *   itself with recovery probes instead.
 * - On shutdown it stops claiming and drains the attempts in flight before it returns.
 */

export interface TaskContext {
  lease: Lease;
  /** app_runtime pool for fenced business effects in the task's workspace. */
  runtime: Pool;
  /** Aborted when the lease is lost, a cancellation is requested, or the worker shuts down. */
  signal: AbortSignal;
  /** Store resumable progress (also extends the lease). */
  progress: (value: unknown) => Promise<void>;
}

export type TaskHandler = (ctx: TaskContext) => Promise<void>;

/** A failure that a retry cannot fix (invalid input, forbidden action): the task fails at once. */
export class PermanentTaskError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PermanentTaskError';
  }
}

export type AbortReason = 'lease_lost' | 'cancel_requested' | 'shutdown';

export interface TaskWorkerEvent {
  type: 'claimed' | 'completed' | 'failed' | 'cancelled' | 'lease_lost' | 'probe' | 'stopped';
  taskId?: string;
  kind?: string;
  detail?: string;
}

export interface TaskWorkerOptions {
  worker: Pool;
  runtime: Pool;
  workerId: string;
  zone: string;
  handlers: ReadonlyMap<string, TaskHandler>;
  signal: AbortSignal;
  concurrency?: number;
  perWorkspaceLimit?: number;
  idleMs?: number;
  /** Resource pressure in [0, 1]; undefined when it cannot be measured. */
  measurePressure?: () => number | undefined;
  onEvent?: (event: TaskWorkerEvent) => void;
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

/** Error text kept in the task row: the error's name and code only, never its message (it may hold data). */
function errorLabel(error: unknown): string {
  if (error instanceof PermanentTaskError) return `PermanentTaskError: ${error.code.slice(0, 80)}`;
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? `${error.name}: ${code.slice(0, 40)}` : error.name;
  }
  return 'unknown error';
}

/** Process resource pressure: the larger of event-loop utilization and heap use. */
export function processPressureMeter(): () => number {
  let last = performance.eventLoopUtilization();
  return () => {
    const now = performance.eventLoopUtilization();
    const loop = performance.eventLoopUtilization(now, last).utilization;
    last = now;
    const heap = getHeapStatistics();
    return Math.max(loop, heap.used_heap_size / heap.heap_size_limit);
  };
}

/** One recovery probe: a round trip on both pools, timed. */
export async function probe(worker: Pool, runtime: Pool): Promise<{ ok: boolean; latencyMs: number }> {
  const started = performance.now();
  try {
    await withContext(worker, {}, (tx) => tx.query('SELECT 1'));
    await withContext(runtime, {}, (tx) => tx.query('SELECT 1'));
    return { ok: true, latencyMs: performance.now() - started };
  } catch {
    return { ok: false, latencyMs: performance.now() - started };
  }
}

async function runAttempt(o: TaskWorkerOptions, lease: Lease, handler: TaskHandler): Promise<void> {
  const controller = new AbortController();
  const abort = (reason: AbortReason) => {
    if (!controller.signal.aborted) controller.abort(reason);
  };
  const onShutdown = () => {
    abort('shutdown');
  };
  o.signal.addEventListener('abort', onShutdown, { once: true });
  // Beat twice per heartbeat interval; the lease lasts three intervals (MISSED_BEATS).
  const beat = async (progress?: unknown) => {
    const r = await heartbeat(o.worker, lease, progress);
    if (!r.held) abort('lease_lost');
    else if (r.cancelRequested) abort('cancel_requested');
  };
  const timer = setInterval(
    () => {
      beat().catch((error: unknown) => o.onError?.(error));
    },
    Math.max(250, (lease.heartbeatSeconds * 1000) / 2),
  );
  const reason = () => controller.signal.reason as AbortReason | undefined;
  try {
    await handler({ lease, runtime: o.runtime, signal: controller.signal, progress: beat });
    if (reason() === 'lease_lost') o.onEvent?.({ type: 'lease_lost', taskId: lease.taskId, kind: lease.kind });
    else if (reason() === 'cancel_requested') {
      await acknowledgeCancel(o.worker, lease);
      o.onEvent?.({ type: 'cancelled', taskId: lease.taskId, kind: lease.kind });
    } else if (await complete(o.worker, lease)) {
      o.onEvent?.({ type: 'completed', taskId: lease.taskId, kind: lease.kind });
    } else {
      o.onEvent?.({ type: 'lease_lost', taskId: lease.taskId, kind: lease.kind });
    }
  } catch (error) {
    if (reason() === 'lease_lost') {
      o.onEvent?.({ type: 'lease_lost', taskId: lease.taskId, kind: lease.kind });
    } else if (reason() === 'cancel_requested') {
      await acknowledgeCancel(o.worker, lease);
      o.onEvent?.({ type: 'cancelled', taskId: lease.taskId, kind: lease.kind });
    } else {
      const outcome = await fail(o.worker, lease, errorLabel(error), {
        retryable: !(error instanceof PermanentTaskError),
      });
      o.onEvent?.({
        type: outcome === null ? 'lease_lost' : 'failed',
        taskId: lease.taskId,
        kind: lease.kind,
        ...(outcome === null ? {} : { detail: outcome }),
      });
    }
  } finally {
    clearInterval(timer);
    o.signal.removeEventListener('abort', onShutdown);
  }
}

/** Run until `signal` aborts, then drain the attempts in flight. */
export async function runTaskWorker(o: TaskWorkerOptions): Promise<void> {
  const kinds = [...o.handlers.keys()];
  const concurrency = o.concurrency ?? 4;
  const idleMs = o.idleMs ?? 1_000;
  const inFlight = new Set<Promise<void>>();
  const state = await registerWorker(o.worker, o.workerId, o.zone);
  if (state === 'dead') throw new Error('worker id is retired; start under a new id');

  while (!o.signal.aborted) {
    let claimed = 0;
    try {
      if (!(await workerHeartbeat(o.worker, o.workerId, o.measurePressure?.()))) break; // declared dead
      const current = await workerState(o.worker, o.workerId);
      if (current === 'in_therapy') {
        const p = await probe(o.worker, o.runtime);
        await recordProbe(o.worker, o.workerId, p.ok, p.latencyMs);
        o.onEvent?.({ type: 'probe', detail: p.ok ? 'ok' : 'failed' });
      } else if (kinds.length > 0 && inFlight.size < concurrency) {
        const leases = await claim(o.worker, {
          workerId: o.workerId,
          limit: concurrency - inFlight.size,
          kinds,
          ...(o.perWorkspaceLimit === undefined ? {} : { perWorkspaceLimit: o.perWorkspaceLimit }),
        });
        claimed = leases.length;
        for (const lease of leases) {
          const handler = o.handlers.get(lease.kind);
          if (!handler) continue;
          o.onEvent?.({ type: 'claimed', taskId: lease.taskId, kind: lease.kind });
          const run = runAttempt(o, lease, handler).catch((error: unknown) => o.onError?.(error));
          inFlight.add(run);
          void run.finally(() => inFlight.delete(run));
        }
      }
    } catch (error) {
      o.onError?.(error);
    }
    if (claimed === 0) await sleep(idleMs, o.signal);
  }
  await Promise.allSettled([...inFlight]);
  o.onEvent?.({ type: 'stopped' });
}

export interface SupervisorLoopOptions {
  pool: Pool;
  signal: AbortSignal;
  intervalMs?: number;
  options?: SupervisorOptions;
  onTick?: (tick: SupervisorTick) => void;
  onError?: (error: unknown) => void;
}

/** Run the supervisor tick every `intervalMs` until `signal` aborts. */
export async function runSupervisor(o: SupervisorLoopOptions): Promise<void> {
  while (!o.signal.aborted) {
    try {
      o.onTick?.(await superviseOnce(o.pool, o.options ?? DEFAULT_SUPERVISOR_OPTIONS));
    } catch (error) {
      o.onError?.(error);
    }
    await sleep(o.intervalMs ?? 15_000, o.signal);
  }
}
