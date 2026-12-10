import { describe, expect, it } from 'vitest';
import {
  actionKey,
  backoffDelayMs,
  BudgetMeter,
  classifyError,
  decideCanary,
  DEFAULT_CANARY_POLICY,
  DEFAULT_RETRY_POLICY,
  LoopGuard,
  runWithRetries,
  validateCanaryPolicy,
} from './index.js';
import type { CanaryObservation, CanaryState } from './index.js';

const err = (code: string) => Object.assign(new Error(code), { code });

describe('classifyError', () => {
  it('retries only transient errors; unknown errors are permanent', () => {
    expect(classifyError(err('timeout'))).toMatchObject({ kind: 'transient', retryable: true });
    expect(classifyError(err('permission_denied'))).toMatchObject({ kind: 'policy', retryable: false });
    expect(classifyError(err('token_limit'))).toMatchObject({ kind: 'budget', retryable: false });
    expect(classifyError(new Error('boom'))).toMatchObject({
      kind: 'permanent',
      code: 'unknown_error',
      retryable: false,
    });
    expect(classifyError(Object.assign(new Error('x'), { name: 'AbortError' }))).toMatchObject({ kind: 'cancelled' });
    expect(classifyError(err('Not A Code!'))).toMatchObject({ code: 'unknown_error' });
  });
});

describe('backoffDelayMs', () => {
  it('stays within the exponential ceiling and the cap', () => {
    const p = { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 1_000 };
    expect(backoffDelayMs(1, p, () => 0.999)).toBeLessThanOrEqual(100);
    expect(backoffDelayMs(3, p, () => 0.999)).toBeLessThanOrEqual(400);
    expect(backoffDelayMs(9, p, () => 0.999)).toBeLessThanOrEqual(1_000);
    expect(backoffDelayMs(2, p, () => 0)).toBe(0);
    expect(backoffDelayMs(2, p, () => Number.NaN)).toBe(0);
    expect(() => backoffDelayMs(0, p, () => 0)).toThrow(RangeError);
  });
});

describe('runWithRetries', () => {
  const deps = (over: Partial<Parameters<typeof runWithRetries>[2]> = {}) => {
    const waits: number[] = [];
    let clock = 0;
    return {
      waits,
      deps: {
        sleep: (ms: number) => {
          waits.push(ms);
          clock += ms;
          return Promise.resolve();
        },
        random: () => 0.5,
        now: () => clock,
        ...over,
      },
    };
  };

  it('retries transient failures with growing waits, then succeeds', async () => {
    const d = deps();
    let n = 0;
    const r = await runWithRetries(
      () => {
        n += 1;
        return n < 3 ? Promise.reject(err('unavailable')) : Promise.resolve('ok');
      },
      { maxAttempts: 4, baseDelayMs: 100, maxDelayMs: 1_000 },
      d.deps,
    );
    expect(r).toMatchObject({ ok: true, value: 'ok', attempts: 3, stop: 'success' });
    expect(d.waits).toEqual([50, 100]);
  });

  it('never retries a policy denial or an unknown error', async () => {
    for (const code of ['permission_denied', 'weird']) {
      const d = deps();
      let calls = 0;
      const r = await runWithRetries(
        () => {
          calls += 1;
          return Promise.reject(err(code));
        },
        DEFAULT_RETRY_POLICY,
        d.deps,
      );
      expect(r).toMatchObject({ ok: false, attempts: 1, stop: 'not_retryable' });
      expect(calls).toBe(1);
      expect(d.waits).toEqual([]);
    }
  });

  it('stops after the last attempt', async () => {
    const d = deps();
    let calls = 0;
    const r = await runWithRetries(
      () => {
        calls += 1;
        return Promise.reject(err('timeout'));
      },
      { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 },
      d.deps,
    );
    expect(r).toMatchObject({ ok: false, attempts: 3, stop: 'attempts_exhausted' });
    expect(calls).toBe(3);
  });

  it('does not wait past the deadline and honours cancellation', async () => {
    const d = deps({ deadlineAt: 30 });
    const r = await runWithRetries(
      () => Promise.reject(err('timeout')),
      { maxAttempts: 5, baseDelayMs: 1_000, maxDelayMs: 5_000 },
      d.deps,
    );
    expect(r.stop).toBe('deadline');
    expect(d.waits).toEqual([]);
    const ctl = new AbortController();
    ctl.abort();
    const c = await runWithRetries(() => Promise.resolve(1), DEFAULT_RETRY_POLICY, deps({ signal: ctl.signal }).deps);
    expect(c).toMatchObject({ ok: false, attempts: 0, stop: 'cancelled' });
  });

  it('rejects an invalid policy before running anything', async () => {
    let ran = false;
    await expect(
      runWithRetries(
        () => {
          ran = true;
          return Promise.resolve(1);
        },
        { maxAttempts: 0, baseDelayMs: 1, maxDelayMs: 1 },
        deps().deps,
      ),
    ).rejects.toThrow(RangeError);
    expect(ran).toBe(false);
  });
});

describe('LoopGuard', () => {
  it('treats argument key order as the same action and refuses a fourth repeat', () => {
    const g = new LoopGuard({ maxRepeats: 3, maxSteps: 50 });
    const k1 = actionKey('t', { a: 1, b: 2 });
    const k2 = actionKey('t', { b: 2, a: 1 });
    expect(k1).toBe(k2);
    expect(g.check(k1)).toEqual({ allow: true });
    expect(g.check(k2)).toEqual({ allow: true });
    expect(g.check(k1)).toEqual({ allow: true });
    expect(g.check(k2)).toEqual({ allow: false, reason: 'repeated_action' });
  });

  it('detects an A-B-A-B-A cycle before the repeat limit', () => {
    const g = new LoopGuard({ maxRepeats: 10, maxSteps: 50 });
    for (const k of ['A', 'B', 'A', 'B']) expect(g.check(k)).toEqual({ allow: true });
    expect(g.check('A')).toEqual({ allow: false, reason: 'cycle_detected' });
    expect(g.check('C')).toEqual({ allow: true });
  });

  it('refuses a duplicate effect once it succeeded, and stops at the step limit', () => {
    const g = new LoopGuard({ maxRepeats: 10, maxSteps: 3 });
    expect(g.check('pay', true)).toEqual({ allow: true });
    g.recordEffect('pay');
    expect(g.check('pay', true)).toEqual({ allow: false, reason: 'duplicate_effect' });
    expect(g.check('x')).toEqual({ allow: true });
    expect(g.check('y')).toEqual({ allow: true });
    expect(g.check('z')).toEqual({ allow: false, reason: 'step_limit' });
  });
});

describe('BudgetMeter', () => {
  it('stops at each limit and never charges a refused step', () => {
    let now = 0;
    const m = new BudgetMeter({ maxSteps: 2, maxTokens: 100, maxCostMicro: 1_000, deadlineAt: 50 }, () => now);
    expect(m.chargeStep({ tokens: 60 })).toBeNull();
    expect(m.chargeStep({ tokens: 60 })).toBe('token_limit');
    expect(m.chargeStep({ tokens: 10, costMicro: 2_000 })).toBe('cost_limit');
    expect(m.chargeStep({ tokens: 10 })).toBeNull();
    expect(m.chargeStep()).toBe('step_limit');
    expect(m.used).toEqual({ steps: 2, tokens: 70, costMicro: 0 });
    now = 50;
    expect(
      new BudgetMeter({ maxSteps: 5, maxTokens: 1, maxCostMicro: 1, deadlineAt: 50 }, () => now).chargeStep(),
    ).toBe('deadline_exceeded');
    expect(() => m.chargeStep({ tokens: -1 })).toThrow(RangeError);
  });
});

describe('canary policy', () => {
  const policy = { ...DEFAULT_CANARY_POLICY, minSamplesPerStage: 100 };
  const human = (stage: number, approverId = 'reviewer') => ({ stage, approverId, approverKind: 'human' as const });
  const state = (over: Partial<CanaryState> = {}): CanaryState => ({
    currentStage: 10,
    authorId: 'agent-7',
    approvals: [],
    ...over,
  });
  const good: CanaryObservation = {
    candidateSamples: 150,
    candidateErrors: 3,
    stableSamples: 1_000,
    stableErrors: 20,
    securityGatePassed: true,
  };

  it('validates the policy: stages increase to 100 and 100 needs approval', () => {
    expect(() => {
      validateCanaryPolicy(DEFAULT_CANARY_POLICY);
    }).not.toThrow();
    expect(() => {
      validateCanaryPolicy({ ...DEFAULT_CANARY_POLICY, stages: [10, 30, 30, 100] });
    }).toThrow(RangeError);
    expect(() => {
      validateCanaryPolicy({ ...DEFAULT_CANARY_POLICY, stages: [10, 50] });
    }).toThrow(RangeError);
    expect(() => {
      validateCanaryPolicy({ ...DEFAULT_CANARY_POLICY, approvalStages: [10] });
    }).toThrow(RangeError);
  });

  it('holds the start until the gate passed and a human other than the author approved', () => {
    const start = state({ currentStage: 0 });
    expect(decideCanary(policy, start, { ...good, securityGatePassed: false })).toEqual({
      action: 'hold',
      reasons: ['security_gate_failed'],
      stage: 0,
    });
    expect(decideCanary(policy, start, good)).toEqual({ action: 'hold', reasons: ['approval_required'], stage: 0 });
    const agentApproved = state({
      currentStage: 0,
      approvals: [{ stage: 10, approverId: 'agent-9', approverKind: 'agent' }],
    });
    expect(decideCanary(policy, agentApproved, good)).toMatchObject({ action: 'hold' });
    const selfApproved = state({ currentStage: 0, approvals: [human(10, 'agent-7')] });
    expect(decideCanary(policy, selfApproved, good)).toMatchObject({ action: 'hold', reasons: ['approval_required'] });
    expect(decideCanary(policy, state({ currentStage: 0, approvals: [human(10)] }), good)).toEqual({
      action: 'advance',
      toStage: 10,
    });
  });

  it('advances through the stages with enough samples, and needs approval for 100', () => {
    expect(decideCanary(policy, state(), { ...good, candidateSamples: 99 })).toEqual({
      action: 'hold',
      reasons: ['insufficient_samples'],
      stage: 10,
    });
    expect(decideCanary(policy, state(), good)).toEqual({ action: 'advance', toStage: 30 });
    expect(decideCanary(policy, state({ currentStage: 30 }), good)).toEqual({ action: 'advance', toStage: 50 });
    expect(decideCanary(policy, state({ currentStage: 50 }), good)).toEqual({
      action: 'hold',
      reasons: ['approval_required'],
      stage: 50,
    });
    expect(decideCanary(policy, state({ currentStage: 50, approvals: [human(100)] }), good)).toEqual({
      action: 'advance',
      toStage: 100,
    });
    expect(decideCanary(policy, state({ currentStage: 100 }), good)).toEqual({ action: 'complete' });
  });

  it('rolls back on a failed gate, a high error rate or a regression against stable, and on bad data', () => {
    expect(decideCanary(policy, state(), { ...good, securityGatePassed: false })).toEqual({
      action: 'rollback',
      reasons: ['security_gate_failed'],
    });
    expect(decideCanary(policy, state(), { ...good, candidateErrors: 20 })).toMatchObject({
      action: 'rollback',
      reasons: ['error_rate_above_limit', 'error_rate_regression'],
    });
    const regress = decideCanary(policy, state(), {
      candidateSamples: 1_000,
      candidateErrors: 40,
      stableSamples: 1_000,
      stableErrors: 5,
      securityGatePassed: true,
    });
    expect(regress).toEqual({ action: 'rollback', reasons: ['error_rate_regression'] });
    expect(decideCanary(policy, state(), { ...good, candidateErrors: 200 })).toEqual({
      action: 'rollback',
      reasons: ['invalid_observation'],
    });
  });

  it('a stage never passes on a good rate alone: too few samples hold even a perfect candidate', () => {
    expect(decideCanary(policy, state(), { ...good, candidateSamples: 5, candidateErrors: 0 })).toMatchObject({
      action: 'hold',
    });
  });
});
