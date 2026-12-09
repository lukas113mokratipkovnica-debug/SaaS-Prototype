/**
 * Retry delay with "equal jitter": attempt n waits between base·2^(n-1) and base·2^n, capped.
 * Portions adapted from timgit/pg-boss at fa80ef8 (src/plans.ts, failJobsBody), MIT License,
 * Copyright (c) 2016 Tim Jones. See THIRD_PARTY_NOTICES.md.
 *
 * The scheduler computes the same formula in SQL on database time (RETRY_DELAY_SQL); this
 * function exists for tests and for callers that need the bounds.
 */
export const MAX_EXPONENT = 16;

export interface RetryShape {
  baseMs: number;
  maxMs: number;
}

/** Delay before the retry that follows `attempt` (1 = the first attempt failed). `random` is in [0, 1). */
export function retryDelayMs(attempt: number, shape: RetryShape, random: number = Math.random()): number {
  const n = Math.min(MAX_EXPONENT, Math.max(1, attempt));
  const half = 2 ** n / 2;
  return Math.min(shape.maxMs, Math.round(shape.baseMs * (half + half * random)));
}

/** The same delay as SQL over app.durable_tasks columns (milliseconds). */
export const RETRY_DELAY_SQL = `least(retry_max_ms::double precision,
  retry_base_ms * (2 ^ least(${String(MAX_EXPONENT)}, greatest(1, attempt)) / 2
                   + 2 ^ least(${String(MAX_EXPONENT)}, greatest(1, attempt)) / 2 * random()))`;
