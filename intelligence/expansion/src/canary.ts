/**
 * Canary release policy (F7-06): a pure decision function. Given the policy, the state of a rollout,
 * what was observed for the candidate and who approved, it answers hold, advance, complete or roll
 * back, with reasons. It never deploys anything. An agent cannot approve its own change, and a
 * stage needs enough samples before it can pass.
 */

export interface CanaryPolicy {
  /** Strictly increasing traffic (or task) shares in percent, ending at 100. */
  stages: readonly number[];
  /** Outcomes needed in a stage before it may pass. */
  minSamplesPerStage: number;
  /** Candidate error rate in basis points above which the rollout rolls back. */
  maxErrorRateBp: number;
  /** Candidate error rate may exceed the stable one by at most this many basis points. */
  maxErrorRateRegressionBp: number;
  /** Entering these stages needs a recorded human approval (never the author's). */
  approvalStages: readonly number[];
}

export const DEFAULT_CANARY_POLICY: CanaryPolicy = {
  stages: [10, 30, 50, 100],
  minSamplesPerStage: 200,
  maxErrorRateBp: 500,
  maxErrorRateRegressionBp: 100,
  approvalStages: [10, 100],
};

export function validateCanaryPolicy(policy: CanaryPolicy): void {
  const { stages } = policy;
  const increasing = stages.every(
    (s, i) => Number.isInteger(s) && s >= 1 && s <= 100 && (i === 0 || s > (stages[i - 1] ?? 0)),
  );
  const ok =
    stages.length >= 1 &&
    stages.length <= 10 &&
    increasing &&
    stages[stages.length - 1] === 100 &&
    Number.isInteger(policy.minSamplesPerStage) &&
    policy.minSamplesPerStage >= 1 &&
    Number.isInteger(policy.maxErrorRateBp) &&
    policy.maxErrorRateBp >= 0 &&
    policy.maxErrorRateBp <= 10_000 &&
    Number.isInteger(policy.maxErrorRateRegressionBp) &&
    policy.maxErrorRateRegressionBp >= 0 &&
    policy.maxErrorRateRegressionBp <= 10_000 &&
    policy.approvalStages.every((s) => stages.includes(s)) &&
    policy.approvalStages.includes(100);
  if (!ok) throw new RangeError('invalid canary policy: stages must increase to 100 and 100 needs approval');
}

export interface CanaryApproval {
  stage: number;
  approverId: string;
  approverKind: 'human' | 'agent';
}

export interface CanaryObservation {
  candidateSamples: number;
  candidateErrors: number;
  stableSamples: number;
  stableErrors: number;
  /** Result of the security and dependency gate for this exact candidate artifact. */
  securityGatePassed: boolean;
}

export interface CanaryState {
  /** Current stage percent, or 0 before the rollout started. */
  currentStage: number;
  /** Who produced the candidate (the agent or person that proposed the change). */
  authorId: string;
  approvals: readonly CanaryApproval[];
}

export type CanaryReason =
  | 'security_gate_failed'
  | 'error_rate_above_limit'
  | 'error_rate_regression'
  | 'insufficient_samples'
  | 'approval_required'
  | 'invalid_observation';

export type CanaryDecision =
  | { action: 'rollback'; reasons: CanaryReason[] }
  | { action: 'hold'; reasons: CanaryReason[]; stage: number }
  | { action: 'advance'; toStage: number }
  | { action: 'complete' };

function rateBp(errors: number, samples: number): number {
  return samples === 0 ? 0 : Math.floor((errors * 10_000) / samples);
}

/** An approval counts only if it is human, for that stage, and not from the author. */
export function hasValidApproval(state: CanaryState, stage: number): boolean {
  return state.approvals.some(
    (a) => a.stage === stage && a.approverKind === 'human' && a.approverId !== state.authorId,
  );
}

export function decideCanary(policy: CanaryPolicy, state: CanaryState, obs: CanaryObservation): CanaryDecision {
  validateCanaryPolicy(policy);
  const counts = [obs.candidateSamples, obs.candidateErrors, obs.stableSamples, obs.stableErrors];
  if (
    counts.some((n) => !Number.isInteger(n) || n < 0) ||
    obs.candidateErrors > obs.candidateSamples ||
    obs.stableErrors > obs.stableSamples
  ) {
    return { action: 'rollback', reasons: ['invalid_observation'] };
  }
  const firstStage = policy.stages[0] ?? 100;
  // Before the rollout starts: a failed security gate or a missing approval blocks the first stage.
  if (state.currentStage === 0) {
    if (!obs.securityGatePassed) return { action: 'hold', reasons: ['security_gate_failed'], stage: 0 };
    if (policy.approvalStages.includes(firstStage) && !hasValidApproval(state, firstStage)) {
      return { action: 'hold', reasons: ['approval_required'], stage: 0 };
    }
    return { action: 'advance', toStage: firstStage };
  }
  const reasons: CanaryReason[] = [];
  if (!obs.securityGatePassed) reasons.push('security_gate_failed');
  const candidate = rateBp(obs.candidateErrors, obs.candidateSamples);
  const stable = rateBp(obs.stableErrors, obs.stableSamples);
  // Health problems that need no large sample: a gross failure rate with enough data to be real.
  if (obs.candidateSamples >= policy.minSamplesPerStage) {
    if (candidate > policy.maxErrorRateBp) reasons.push('error_rate_above_limit');
    if (candidate - stable > policy.maxErrorRateRegressionBp) reasons.push('error_rate_regression');
  }
  if (reasons.length > 0) return { action: 'rollback', reasons };
  if (obs.candidateSamples < policy.minSamplesPerStage)
    return { action: 'hold', reasons: ['insufficient_samples'], stage: state.currentStage };
  const index = policy.stages.indexOf(state.currentStage);
  const next = index < 0 ? undefined : policy.stages[index + 1];
  if (next === undefined) return { action: 'complete' };
  if (policy.approvalStages.includes(next) && !hasValidApproval(state, next)) {
    return { action: 'hold', reasons: ['approval_required'], stage: state.currentStage };
  }
  return { action: 'advance', toStage: next };
}
