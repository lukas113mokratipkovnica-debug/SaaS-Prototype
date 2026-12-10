/**
 * Retry delay with equal jitter: after failed attempt n the task waits a random time between
 * base·2^(n-1) and base·2^n, never more than the configured maximum. Half of the window is fixed,
 * so retries never collapse to zero; the other half is random, so many tasks that failed together
 * do not retry together.
 *
 * The scheduler evaluates the same expression in SQL on database time (RETRY_DELAY_SQL); this
 * function exists for tests and for callers that need the bounds.
 */
export const MAX_EXPONENT = 16;

export interface RetryShape {
  baseMs: number;
  maxMs: number;
}

/** Delay before the retry that follows `attempt` (1 = the first attempt failed). `random` is in [0, 1). */
export function retryDelayMs(attempt: number, shape: RetryShape, random: number = Math.random()): number {
  const window = shape.baseMs * 2 ** (Math.min(MAX_EXPONENT, Math.max(1, attempt)) - 1);
  return Math.min(shape.maxMs, Math.round(window * (1 + random)));
}

/** The same delay as SQL over app.durable_tasks columns (milliseconds). */
export const RETRY_DELAY_SQL = `least(retry_max_ms::double precision,
  retry_base_ms * 2 ^ (least(${String(MAX_EXPONENT)}, greatest(1, attempt)) - 1) * (1 + random()))`;
