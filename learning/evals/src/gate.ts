import { createHash } from 'node:crypto';

/**
 * Promotion gate (F6). A candidate replaces the active subject only when it is measured on the
 * same frozen suite as the baseline, beats it on the primary metric by at least the suite's
 * minimum improvement, and does not make the guard metric worse than the suite allows. Both
 * metrics are errors: lower is better. A rejected candidate is the documented no-go: the active
 * subject stays as it is, so a failed experiment can never cause a regression.
 */

export type GateReason =
  'suite_mismatch' | 'too_few_points' | 'invalid_metric' | 'same_subject' | 'no_improvement' | 'guard_regression';

export interface GateSuite {
  casesSha256: string;
  minPoints: number;
  /** Required relative improvement of the primary metric, in basis points (500 = 5 %). */
  minImprovementBp: number;
  /** Largest allowed relative worsening of the guard metric, in basis points. */
  maxGuardRegressionBp: number;
}

export interface GateRun {
  subjectRef: string;
  casesSha256: string;
  points: number;
  primary: number;
  guard: number;
}

export interface GateResult {
  eligible: boolean;
  reasons: GateReason[];
  /** Relative improvement of the primary metric in basis points; null when not measurable. */
  improvementBp: number | null;
}

const BP = 10_000;
const MIN_BP = -1_000_000;

const validMetric = (value: number): boolean => Number.isFinite(value) && value >= 0;

/** Relative change from `before` to `after` in basis points, positive when `after` is smaller. */
function improvement(before: number, after: number): number {
  if (before === 0) return after === 0 ? 0 : MIN_BP;
  return Math.max(MIN_BP, Math.min(BP, Math.floor(((before - after) / before) * BP)));
}

export function decidePromotion(suite: GateSuite, baseline: GateRun, candidate: GateRun): GateResult {
  const reasons: GateReason[] = [];
  if (baseline.casesSha256 !== suite.casesSha256 || candidate.casesSha256 !== suite.casesSha256) {
    reasons.push('suite_mismatch');
  }
  if (baseline.points !== candidate.points || candidate.points < suite.minPoints) reasons.push('too_few_points');
  if (baseline.subjectRef === candidate.subjectRef) reasons.push('same_subject');
  const metricsValid = [baseline.primary, baseline.guard, candidate.primary, candidate.guard].every(validMetric);
  if (!metricsValid) {
    reasons.push('invalid_metric');
    return { eligible: false, reasons, improvementBp: null };
  }
  const improvementBp = improvement(baseline.primary, candidate.primary);
  if (improvementBp <= 0 || improvementBp < suite.minImprovementBp) reasons.push('no_improvement');
  // The guard may not get worse by more than the allowance (a negative improvement is a worsening).
  if (-improvement(baseline.guard, candidate.guard) > suite.maxGuardRegressionBp) reasons.push('guard_regression');
  return { eligible: reasons.length === 0, reasons, improvementBp };
}

/** JSON with object keys sorted at every level, so equal values always produce the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
      throw new TypeError('value is not representable as JSON');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** SHA-256 of the canonical JSON of a suite's cases: the identity of a frozen suite. */
export function casesDigest(cases: unknown): string {
  return createHash('sha256').update(canonicalJson(cases)).digest('hex');
}
