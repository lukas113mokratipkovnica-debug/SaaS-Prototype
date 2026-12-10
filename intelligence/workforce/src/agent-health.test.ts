import { describe, expect, it } from 'vitest';
import { classifyAgentHealth, DEFAULT_AGENT_HEALTH_THRESHOLDS } from './agent-health.js';

const sample = (succeeded: number, failed: number, denied: number) => ({
  total: succeeded + failed + denied,
  succeeded,
  failed,
  denied,
});

describe('classifyAgentHealth', () => {
  it('needs enough finished tasks before judging', () => {
    expect(classifyAgentHealth(sample(0, 4, 0))).toEqual({ verdict: 'insufficient_data', reasons: ['too_few_tasks'] });
  });
  it('is healthy when most tasks succeed', () => {
    expect(classifyAgentHealth(sample(9, 1, 0))).toEqual({ verdict: 'healthy', reasons: [] });
  });
  it('is degraded on a high failure or denial rate', () => {
    expect(classifyAgentHealth(sample(6, 4, 0))).toEqual({ verdict: 'degraded', reasons: ['failure_rate'] });
    expect(classifyAgentHealth(sample(8, 0, 2))).toEqual({ verdict: 'degraded', reasons: ['denial_rate'] });
  });
  it('recommends quarantine on a very high failure rate', () => {
    expect(classifyAgentHealth(sample(1, 4, 0))).toEqual({
      verdict: 'quarantine_recommended',
      reasons: ['failure_rate'],
    });
  });
  it('recommends quarantine when half of the tasks were refused by the guard', () => {
    expect(classifyAgentHealth(sample(3, 0, 3))).toEqual({
      verdict: 'quarantine_recommended',
      reasons: ['denial_rate'],
    });
  });
  it('recommends quarantine on many denials even when the rate is low', () => {
    const r = classifyAgentHealth(sample(190, 0, 10));
    expect(r.verdict).toBe('quarantine_recommended');
    expect(r.reasons).toEqual(['denial_count']);
  });
  it('is deterministic and rejects invalid input', () => {
    expect(classifyAgentHealth(sample(6, 4, 0))).toEqual(classifyAgentHealth(sample(6, 4, 0)));
    expect(() => classifyAgentHealth({ total: 5, succeeded: 4, failed: 4, denied: 0 })).toThrow(RangeError);
    expect(() => classifyAgentHealth({ total: -1, succeeded: 0, failed: 0, denied: 0 })).toThrow(RangeError);
    expect(() => classifyAgentHealth(sample(5, 0, 0), { ...DEFAULT_AGENT_HEALTH_THRESHOLDS, minTasks: 0 })).toThrow(
      RangeError,
    );
    expect(() =>
      classifyAgentHealth(sample(5, 0, 0), {
        ...DEFAULT_AGENT_HEALTH_THRESHOLDS,
        degradedFailureRate: 0.9,
        quarantineFailureRate: 0.5,
      }),
    ).toThrow(RangeError);
  });
});
