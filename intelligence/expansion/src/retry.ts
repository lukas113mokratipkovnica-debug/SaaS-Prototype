/**
 * Bounded retries around nondeterministic work (F7-03). Pure and dependency free: time, sleeping
 * and randomness are injected, so every path is testable and nothing here can run without limit.
 */

export type ErrorKind = 'transient' | 'permanent' | 'policy' | 'budget' | 'cancelled';

export interface ClassifiedError {
  kind: ErrorKind;
  code: string;
  retryable: boolean;
}

const TRANSIENT = new Set(['timeout', 'rate_limited', 'unavailable', 'connection_reset', 'overloaded']);
const POLICY = new Set(['permission_denied', 'policy_denied', 'approval_required', 'forbidden']);
const BUDGET = new Set(['budget_exhausted', 'token_limit', 'cost_limit', 'step_limit', 'deadline_exceeded']);

/** Map an error to a kind. Unknown errors are permanent: an unknown failure is never retried blindly. */
export function classifyError(error: unknown): ClassifiedError {
  const code = errorCode(error);
  if (code === 'cancelled' || code === 'aborted') return { kind: 'cancelled', code, retryable: false };
  if (POLICY.has(code)) return { kind: 'policy', code, retryable: false };
  if (BUDGET.has(code)) return { kind: 'budget', code, retryable: false };
  if (TRANSIENT.has(code)) return { kind: 'transient', code, retryable: true };
  return { kind: 'permanent', code, retryable: false };
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const candidate = (error as { code?: unknown }).code;
    if (typeof candidate === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(candidate)) return candidate;
    if ((error as { name?: unknown }).name === 'AbortError') return 'aborted';
  }
  return 'unknown_error';
}

export interface RetryPolicy {
  /** Total attempts including the first one: 1 to 10. */
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 5_000 };

export function validateRetryPolicy(policy: RetryPolicy): void {
  const ok =
    Number.isInteger(policy.maxAttempts) &&
    policy.maxAttempts >= 1 &&
    policy.maxAttempts <= 10 &&
    Number.isFinite(policy.baseDelayMs) &&
    policy.baseDelayMs >= 1 &&
    Number.isFinite(policy.maxDelayMs) &&
    policy.maxDelayMs >= policy.baseDelayMs &&
    policy.maxDelayMs <= 600_000;
  if (!ok) throw new RangeError('invalid retry policy');
}

/**
 * Exponential backoff with full jitter: a uniform delay in [0, min(max, base * 2^(attempt-1))].
 * `attempt` is the number of the attempt that just failed (1 for the first). `random` returns [0, 1).
 */
export function backoffDelayMs(attempt: number, policy: RetryPolicy, random: () => number): number {
  if (!Number.isInteger(attempt) || attempt < 1) throw new RangeError('attempt must be a positive integer');
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.min(attempt - 1, 30));
  const r = random();
  const unit = Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.999_999_999) : 0;
  return Math.floor(unit * (ceiling + 1));
}

export type RetryStop = 'success' | 'not_retryable' | 'attempts_exhausted' | 'deadline' | 'cancelled';

export interface RetryResult<T> {
  ok: boolean;
  value?: T;
  error?: ClassifiedError;
  attempts: number;
  stop: RetryStop;
}

export interface RetryDeps {
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  now: () => number;
  /** Absolute time (ms since epoch) after which no attempt and no wait may start. */
  deadlineAt?: number;
  signal?: AbortSignal;
}

/**
 * Run `work` up to `policy.maxAttempts` times. Only transient errors are retried; a wait that would
 * cross the deadline is skipped and the run stops instead; an aborted signal stops it at once.
 */
export async function runWithRetries<T>(
  work: (attempt: number) => Promise<T>,
  policy: RetryPolicy,
  deps: RetryDeps,
): Promise<RetryResult<T>> {
  validateRetryPolicy(policy);
  let last: ClassifiedError | undefined;
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    if (deps.signal?.aborted === true) return stopped('cancelled', attempt - 1, last);
    if (deps.deadlineAt !== undefined && deps.now() >= deps.deadlineAt) return stopped('deadline', attempt - 1, last);
    try {
      return { ok: true, value: await work(attempt), attempts: attempt, stop: 'success' };
    } catch (error) {
      last = classifyError(error);
      if (!last.retryable) return stopped(last.kind === 'cancelled' ? 'cancelled' : 'not_retryable', attempt, last);
      if (attempt === policy.maxAttempts) return stopped('attempts_exhausted', attempt, last);
      const wait = backoffDelayMs(attempt, policy, deps.random);
      if (deps.deadlineAt !== undefined && deps.now() + wait >= deps.deadlineAt)
        return stopped('deadline', attempt, last);
      await deps.sleep(wait);
    }
  }
  return stopped('attempts_exhausted', policy.maxAttempts, last);
}

function stopped<T>(stop: RetryStop, attempts: number, error: ClassifiedError | undefined): RetryResult<T> {
  return error === undefined ? { ok: false, attempts, stop } : { ok: false, error, attempts, stop };
}
