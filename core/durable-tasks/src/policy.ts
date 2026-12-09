/**
 * F5 reliability policy (F5-04). Small deny rules, each returning a reason or null; a decision is
 * allowed only when no rule denies. The structure follows the deny-set pattern of the OPA
 * community library (open-policy-agent/library at 75fd87d, Apache-2.0, kubernetes/mutating-admission
 * and terraform blast-radius examples); no Rego was copied, the rules are our own TypeScript.
 *
 * This policy decides only reliability questions (which worker may run what, which health
 * transitions are allowed). Tenant authorization stays in @saas/authorization and is authoritative.
 */

export const HEALTH_STATES = ['healthy', 'degraded', 'in_therapy', 'quarantined', 'dead'] as const;
export type HealthState = (typeof HEALTH_STATES)[number];
export type TaskRisk = 'low' | 'high';

export interface Decision {
  allowed: boolean;
  reasons: string[];
}

type Rule<C> = (ctx: C) => string | null;

function decide<C>(rules: readonly Rule<C>[], ctx: C): Decision {
  const reasons = rules.map((rule) => rule(ctx)).filter((r): r is string => r !== null);
  return { allowed: reasons.length === 0, reasons };
}

// --- Claim eligibility ------------------------------------------------------------------------

/**
 * Risk classes a worker in `state` may claim. Unknown (unregistered) workers claim nothing:
 * unknown health is never healthy. Degraded workers run explicit low-risk tasks only.
 */
export function claimableRisks(state: HealthState | null): TaskRisk[] {
  switch (state) {
    case 'healthy':
      return ['low', 'high'];
    case 'degraded':
      return ['low'];
    default:
      return [];
  }
}

export interface ClaimContext {
  state: HealthState | null;
  risk: TaskRisk;
}

export const CLAIM_RULES: readonly Rule<ClaimContext>[] = [
  (c) => (c.state === null ? 'worker is not registered (unknown health)' : null),
  (c) => (c.state === 'quarantined' ? 'worker is quarantined' : null),
  (c) => (c.state === 'dead' ? 'worker is dead' : null),
  (c) => (c.state === 'in_therapy' ? 'worker is in therapy' : null),
  (c) => (c.state === 'degraded' && c.risk === 'high' ? 'degraded worker may run low-risk tasks only' : null),
];

export function decideClaim(ctx: ClaimContext): Decision {
  return decide(CLAIM_RULES, ctx);
}

// --- Health transitions -----------------------------------------------------------------------

/** Allowed edges of the health state machine (spec §15). `dead` is terminal. */
export const HEALTH_EDGES: Readonly<Record<HealthState, readonly HealthState[]>> = {
  healthy: ['degraded', 'in_therapy', 'quarantined', 'dead'],
  degraded: ['healthy', 'in_therapy', 'quarantined', 'dead'],
  in_therapy: ['healthy', 'quarantined', 'dead'],
  quarantined: ['in_therapy', 'dead'],
  dead: [],
};

export interface HealthTransitionContext {
  from: HealthState;
  to: HealthState;
  /** Who asks: `supervisor` for automatic evaluation, otherwise an operator or security reviewer id. */
  actor: string;
  /** For leaving quarantine: who quarantined the worker. */
  quarantinedBy?: string | null;
  /** True when the database clock is still before cooldown_until. */
  inCooldown: boolean;
  /** Consecutive evaluations that support the move (hysteresis). */
  streak: number;
  requiredStreak: number;
}

export const HEALTH_RULES: readonly Rule<HealthTransitionContext>[] = [
  (c) => (HEALTH_EDGES[c.from].includes(c.to) ? null : `transition ${c.from} -> ${c.to} is not allowed`),
  // Leaving quarantine needs an independent security review: never the supervisor, never the
  // actor that quarantined the worker.
  (c) =>
    c.from === 'quarantined' && c.actor === 'supervisor' ? 'only a security reviewer may release quarantine' : null,
  (c) =>
    c.from === 'quarantined' && c.quarantinedBy !== undefined && c.quarantinedBy === c.actor
      ? 'the actor that quarantined a worker cannot release it'
      : null,
  // Automatic recovery waits for the cooldown and for a sustained signal.
  (c) => (c.actor === 'supervisor' && c.to === 'healthy' && c.inCooldown ? 'cooldown has not elapsed' : null),
  (c) =>
    c.actor === 'supervisor' && c.to !== 'quarantined' && c.to !== 'dead' && c.streak < c.requiredStreak
      ? `signal not sustained (${String(c.streak)}/${String(c.requiredStreak)} evaluations)`
      : null,
];

export function decideHealthTransition(ctx: HealthTransitionContext): Decision {
  return decide(HEALTH_RULES, ctx);
}

// --- Retry of a failed step -------------------------------------------------------------------

export interface RetryContext {
  attempt: number;
  maxAttempts: number;
  /** A started external step without confirmation: the outcome is unknown. */
  unconfirmedExternalStep: boolean;
  retryable: boolean;
  deadlinePassed: boolean;
}

export type RetryOutcome = 'retry_wait' | 'dead' | 'failed' | 'unknown_outcome';

/** What happens to an attempt that failed or lost its lease. Never a blind retry of an unknown outcome. */
export function decideRetry(ctx: RetryContext): RetryOutcome {
  if (ctx.unconfirmedExternalStep) return 'unknown_outcome';
  if (ctx.deadlinePassed || !ctx.retryable) return 'failed';
  if (ctx.attempt >= ctx.maxAttempts) return 'dead';
  return 'retry_wait';
}
