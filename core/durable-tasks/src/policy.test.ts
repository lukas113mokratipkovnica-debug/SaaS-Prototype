import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './backoff.js';
import { healthScore } from './health.js';
import { sanitizeLabels, verifyBearer, AlertmanagerWebhookSchema } from './incidents.js';
import type { HealthState, HealthTransitionContext } from './policy.js';
import { claimableRisks, decideClaim, decideHealthTransition, decideRetry, HEALTH_EDGES } from './policy.js';
import { assertNoSecretKeys } from './tasks.js';

describe('claim policy', () => {
  it.each([
    ['healthy', 'high', true],
    ['healthy', 'low', true],
    ['degraded', 'low', true],
    ['degraded', 'high', false],
    ['in_therapy', 'low', false],
    ['quarantined', 'low', false],
    ['dead', 'low', false],
    [null, 'low', false],
  ] as const)('%s worker, %s-risk task -> allowed=%s', (state, risk, allowed) => {
    expect(decideClaim({ state, risk }).allowed).toBe(allowed);
    expect(claimableRisks(state).includes(risk)).toBe(allowed);
  });

  it('gives a reason for every denial', () => {
    expect(decideClaim({ state: null, risk: 'low' }).reasons).toEqual(['worker is not registered (unknown health)']);
  });
});

describe('health transition policy', () => {
  const base: HealthTransitionContext = {
    from: 'healthy',
    to: 'degraded',
    actor: 'supervisor',
    inCooldown: false,
    streak: 3,
    requiredStreak: 3,
  };

  it('allows a sustained automatic degradation', () => {
    expect(decideHealthTransition(base)).toEqual({ allowed: true, reasons: [] });
  });

  it('needs a sustained signal (hysteresis)', () => {
    expect(decideHealthTransition({ ...base, streak: 2 }).allowed).toBe(false);
  });

  it('waits for the cooldown before automatic recovery', () => {
    const d = decideHealthTransition({ ...base, from: 'degraded', to: 'healthy', inCooldown: true });
    expect(d.reasons).toContain('cooldown has not elapsed');
  });

  it('never leaves dead', () => {
    for (const to of ['healthy', 'degraded', 'in_therapy', 'quarantined'] as HealthState[]) {
      expect(decideHealthTransition({ ...base, from: 'dead', to, actor: 'operator-1' }).allowed).toBe(false);
    }
  });

  it('releases quarantine only through an independent reviewer into therapy', () => {
    const q = { ...base, from: 'quarantined' as const, to: 'in_therapy' as const, quarantinedBy: 'sec-a' };
    expect(decideHealthTransition({ ...q, actor: 'supervisor' }).allowed).toBe(false);
    expect(decideHealthTransition({ ...q, actor: 'sec-a' }).reasons).toContain(
      'the actor that quarantined a worker cannot release it',
    );
    expect(decideHealthTransition({ ...q, actor: 'sec-b' }).allowed).toBe(true);
    expect(decideHealthTransition({ ...q, actor: 'sec-b', to: 'healthy' }).allowed).toBe(false);
  });

  it('allows quarantine from every live state at once', () => {
    for (const from of ['healthy', 'degraded', 'in_therapy'] as HealthState[]) {
      expect(HEALTH_EDGES[from]).toContain('quarantined');
      expect(decideHealthTransition({ ...base, from, to: 'quarantined', streak: 0 }).allowed).toBe(true);
    }
  });
});

describe('retry policy', () => {
  const ctx = { attempt: 1, maxAttempts: 3, unconfirmedExternalStep: false, retryable: true, deadlinePassed: false };
  it('retries within the budget', () => {
    expect(decideRetry(ctx)).toBe('retry_wait');
  });
  it('dead-letters after the last attempt', () => {
    expect(decideRetry({ ...ctx, attempt: 3 })).toBe('dead');
  });
  it('fails permanent errors', () => {
    expect(decideRetry({ ...ctx, retryable: false })).toBe('failed');
  });
  it('fails past the deadline', () => {
    expect(decideRetry({ ...ctx, deadlinePassed: true })).toBe('failed');
  });
  it('never blindly retries an unknown outcome', () => {
    expect(decideRetry({ ...ctx, unconfirmedExternalStep: true, attempt: 3 })).toBe('unknown_outcome');
  });
});

describe('retry delay', () => {
  const shape = { baseMs: 1000, maxMs: 60_000 };
  it('stays within equal-jitter bounds', () => {
    for (const attempt of [1, 2, 3, 4]) {
      expect(retryDelayMs(attempt, shape, 0)).toBe(1000 * 2 ** (attempt - 1));
      expect(retryDelayMs(attempt, shape, 0.999_999)).toBeLessThanOrEqual(1000 * 2 ** attempt);
    }
  });
  it('is capped', () => {
    expect(retryDelayMs(30, shape, 0.5)).toBe(60_000);
  });
});

describe('health score', () => {
  const good = {
    samples: 50,
    successRate: 1,
    p95LatencyMs: 100,
    latencyBudgetMs: 500,
    resourcePressure: 0,
    validationFailureRate: 0,
  };
  it('is unknown below the minimum sample', () => {
    expect(healthScore({ ...good, samples: 5 })).toBeNull();
  });
  it('is 1 for a perfect signal', () => {
    expect(healthScore(good)).toBe(1);
  });
  it('drops with failures, latency and pressure', () => {
    expect(healthScore({ ...good, successRate: 0.5, p95LatencyMs: 1000, resourcePressure: 0.5 })).toBe(0.6);
  });
  it('treats non-finite input as worst case', () => {
    expect(healthScore({ ...good, successRate: Number.NaN })).toBe(0.6);
  });
});

describe('secrets in payloads', () => {
  it('rejects nested credential-like keys', () => {
    expect(() => {
      assertNoSecretKeys({ order: { apiKey: 'x' } });
    }).toThrow(/payload.order.apiKey/);
    expect(() => {
      assertNoSecretKeys({ orderId: '1', items: [{ sku: 'a' }] });
    }).not.toThrow();
  });
});

describe('alert webhook', () => {
  it('accepts an Alertmanager v4 payload and ignores unknown fields', () => {
    const body = {
      version: '4',
      groupKey: '{}:{alertname="X"}',
      status: 'firing',
      receiver: 'saas',
      truncatedAlerts: 0,
      alerts: [{ status: 'firing', labels: { alertname: 'X' }, annotations: {}, fingerprint: 'abc' }],
    };
    expect(AlertmanagerWebhookSchema.parse(body).alerts).toHaveLength(1);
  });
  it('rejects other versions', () => {
    expect(
      AlertmanagerWebhookSchema.safeParse({ version: '3', groupKey: '', status: 'firing', receiver: '', alerts: [] })
        .success,
    ).toBe(false);
  });
  it('keeps only well-formed string labels', () => {
    expect(sanitizeLabels({ ok: 'v', 'bad key': 'v', n: 1, long: 'x'.repeat(300) })).toEqual({
      ok: 'v',
      long: 'x'.repeat(200),
    });
  });
  it('checks the bearer token in constant time', () => {
    const token = 't'.repeat(40);
    expect(verifyBearer(`Bearer ${token}`, token)).toBe(true);
    expect(verifyBearer(`Bearer ${token}x`, token)).toBe(false);
    expect(verifyBearer(undefined, token)).toBe(false);
    expect(verifyBearer(token, token)).toBe(false);
    expect(() => verifyBearer('Bearer x', 'short')).toThrow();
  });
});
