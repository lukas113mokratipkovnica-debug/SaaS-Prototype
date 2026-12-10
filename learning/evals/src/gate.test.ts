// Promotion gate and frozen-suite digest. SYNTHETIC TEST DATA ONLY.
import { describe, expect, it } from 'vitest';
import type { GateRun, GateSuite } from './gate.js';
import { canonicalJson, casesDigest, decidePromotion } from './gate.js';

const SHA = 'a'.repeat(64);
const suite: GateSuite = { casesSha256: SHA, minPoints: 14, minImprovementBp: 500, maxGuardRegressionBp: 1000 };
const run = (subjectRef: string, primary: number, guard: number, over: Partial<GateRun> = {}): GateRun => ({
  subjectRef,
  casesSha256: SHA,
  points: 14,
  primary,
  guard,
  ...over,
});

describe('decidePromotion', () => {
  it('promotes a candidate that clears the improvement bar without hurting the guard', () => {
    expect(decidePromotion(suite, run('naive', 10, 12), run('seasonal_naive:7', 8, 11))).toEqual({
      eligible: true,
      reasons: [],
      improvementBp: 2000,
    });
  });

  it('records a no-go when the improvement is too small, zero or negative', () => {
    expect(decidePromotion(suite, run('naive', 10, 12), run('moving_average:7', 9.6, 12)).reasons).toEqual([
      'no_improvement',
    ]);
    expect(decidePromotion(suite, run('naive', 10, 12), run('moving_average:7', 10, 12)).reasons).toEqual([
      'no_improvement',
    ]);
    const worse = decidePromotion(suite, run('naive', 10, 12), run('moving_average:7', 15, 12));
    expect(worse).toMatchObject({ eligible: false, improvementBp: -5000 });
  });

  it('refuses a candidate whose guard metric gets worse than allowed', () => {
    const result = decidePromotion(suite, run('naive', 10, 10), run('seasonal_naive:7', 8, 11.5));
    expect(result.reasons).toEqual(['guard_regression']);
    // Exactly at the allowance is still fine.
    expect(decidePromotion(suite, run('naive', 10, 10), run('seasonal_naive:7', 8, 11)).eligible).toBe(true);
  });

  it('refuses runs on another suite, with too few or unequal points, or of the same subject', () => {
    const other = 'b'.repeat(64);
    expect(decidePromotion(suite, run('naive', 10, 12), run('x', 1, 1, { casesSha256: other })).reasons).toContain(
      'suite_mismatch',
    );
    expect(decidePromotion(suite, run('naive', 10, 12), run('x', 1, 1, { points: 7 })).reasons).toContain(
      'too_few_points',
    );
    expect(decidePromotion(suite, run('naive', 10, 12), run('naive', 1, 1)).reasons).toContain('same_subject');
  });

  it('refuses non-finite or negative metrics without computing an improvement', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(decidePromotion(suite, run('naive', 10, 12), run('x', bad, 1))).toEqual({
        eligible: false,
        reasons: ['invalid_metric'],
        improvementBp: null,
      });
    }
  });

  it('cannot improve on a perfect baseline', () => {
    expect(decidePromotion(suite, run('naive', 0, 0), run('x', 0, 0)).reasons).toEqual(['no_improvement']);
    expect(decidePromotion(suite, run('naive', 0, 0), run('x', 1, 1)).reasons).toEqual([
      'no_improvement',
      'guard_regression',
    ]);
  });
});

describe('casesDigest', () => {
  it('is independent of key order and sensitive to every value', () => {
    const a = { series: [1, 2, 3], config: { horizon: 1, folds: 2 } };
    const b = { config: { folds: 2, horizon: 1 }, series: [1, 2, 3] };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(casesDigest(a)).toBe(casesDigest(b));
    expect(casesDigest(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(casesDigest({ ...a, series: [1, 2, 4] })).not.toBe(casesDigest(a));
    expect(casesDigest({ ...a, series: [3, 2, 1] })).not.toBe(casesDigest(a));
  });
  it('refuses values JSON cannot represent', () => {
    expect(() => canonicalJson(undefined)).toThrow(TypeError);
    expect(() => canonicalJson(() => 1)).toThrow(TypeError);
  });
});
