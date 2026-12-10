// F6 evaluation registry against a real PostgreSQL as the runtime role: freeze a suite, let the
// server measure a candidate against the active forecaster, approve or roll back a promotion.
// Only owners and managers (operations.configure) act; the server computes every metric; another
// workspace never sees a suite, a decision or the active subject; the evidence is append-only.
// SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import {
  approvePromotion,
  createForecastSuite,
  evaluateForecaster,
  getActiveForecaster,
  rollbackPromotion,
} from '@saas/learning-evals';
import { DomainError } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from '../f3/fixtures.js';
import { resolveActor, runtimePool, seedOrg } from '../f3/fixtures.js';

interface Shop {
  org: Org;
  owner: string;
  manager: string;
  operator: string;
  customer: string;
}
const access = (shop: Shop, userId: string) => ({
  userId,
  workspaceId: shop.org.workspaceId,
  correlationId: `f6-${randomUUID().slice(0, 8)}`,
});
async function build(label: string): Promise<Shop> {
  const org = await seedOrg(label, { owner: 'owner', manager: 'manager', operator: 'operator', customer: 'customer' });
  const id = async (key: string) => (await resolveActor(org, key)).userId;
  return {
    org,
    owner: await id('owner'),
    manager: await id('manager'),
    operator: await id('operator'),
    customer: await id('customer'),
  };
}

const PATTERN = [10, 20, 30, 40];
/** Four-step seasonal pattern with a slight trend: a seasonal forecaster must beat the naive one. */
const seasonal = (n = 40) => Array.from({ length: n }, (_, i) => (PATTERN[i % 4] ?? 0) + i * 0.1);
/** A series with no pattern a seasonal forecaster can use better than the naive one. */
const flat = (n = 40) => Array.from({ length: n }, () => 100);
const SEASONAL = { kind: 'seasonal_naive', season: 4 };
const key = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;

async function expectDomain(promise: Promise<unknown>, code?: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  if (code) expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

describe('F6 evaluation registry', () => {
  let shop: Shop;
  let other: Shop;
  beforeAll(async () => {
    shop = await build('f6-eval-a');
    other = await build('f6-eval-b');
  });
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });

  async function freeze(suiteKey: string, series = seasonal()) {
    return createForecastSuite(runtimePool, access(shop, shop.owner), { suiteKey, series, horizon: 4, folds: 3 });
  }

  it('freezes a suite, measures a candidate on the server, promotes it on approval and rolls it back', async () => {
    const k = key('promote');
    const suite = await freeze(k);
    expect(suite).toMatchObject({ suiteKey: k, version: 1, points: 12 });
    expect(suite.casesSha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await getActiveForecaster(runtimePool, access(shop, shop.manager), { suiteKey: k })).version).toBe(0);

    const decision = await evaluateForecaster(runtimePool, access(shop, shop.manager), {
      suiteId: suite.suiteId,
      candidate: SEASONAL,
    });
    expect(decision.eligible).toBe(true);
    expect(decision.reasons).toEqual([]);
    expect(decision.candidate.mae).toBeLessThan(decision.baseline.mae);
    expect(decision.baseline.ref).toBe('naive');

    const active = await approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: decision.decisionId });
    expect(active.spec).toEqual(SEASONAL);
    expect(active.version).toBe(1);
    expect((await getActiveForecaster(runtimePool, access(shop, shop.owner), { suiteKey: k })).ref).toBe(active.ref);

    const back = await rollbackPromotion(runtimePool, access(shop, shop.owner), { suiteKey: k });
    expect(back.spec).toEqual({ kind: 'naive' });
    await expectDomain(
      rollbackPromotion(runtimePool, access(shop, shop.owner), { suiteKey: k }),
      'nothing_to_roll_back',
    );
  });

  it('refuses to approve an ineligible decision and leaves the default in use', async () => {
    const k = key('ineligible');
    const suite = await freeze(k, flat());
    const decision = await evaluateForecaster(runtimePool, access(shop, shop.owner), {
      suiteId: suite.suiteId,
      candidate: SEASONAL,
    });
    expect(decision.eligible).toBe(false);
    expect(decision.reasons.length).toBeGreaterThan(0);
    await expectDomain(
      approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: decision.decisionId }),
      'decision_not_eligible',
    );
    expect((await getActiveForecaster(runtimePool, access(shop, shop.owner), { suiteKey: k })).version).toBe(0);
  });

  it('refuses a decision applied twice, a stale baseline and an outdated suite version', async () => {
    const k = key('stale');
    const suite = await freeze(k);
    const a = await evaluateForecaster(runtimePool, access(shop, shop.owner), {
      suiteId: suite.suiteId,
      candidate: SEASONAL,
    });
    const b = await evaluateForecaster(runtimePool, access(shop, shop.owner), {
      suiteId: suite.suiteId,
      candidate: { kind: 'seasonal_naive', season: 8 },
    });
    await approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: a.decisionId });
    // Same decision twice.
    await expectDomain(
      approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: a.decisionId }),
      'decision_already_applied',
    );
    // Measured against the old baseline, which is no longer the subject in use.
    expect(b.eligible).toBe(true);
    await expectDomain(
      approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: b.decisionId }),
      'baseline_changed',
    );
    // A newer suite version supersedes older decisions.
    const k2 = key('outdated');
    const v1 = await freeze(k2);
    const decision = await evaluateForecaster(runtimePool, access(shop, shop.owner), {
      suiteId: v1.suiteId,
      candidate: SEASONAL,
    });
    const v2 = await freeze(k2, seasonal(44));
    expect(v2.version).toBe(2);
    await expectDomain(
      approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: decision.decisionId }),
      'suite_outdated',
    );
    expect((await getActiveForecaster(runtimePool, access(shop, shop.owner), { suiteKey: k2 })).version).toBe(0);
  });

  it('computes every metric itself and rejects invented candidates and scores', async () => {
    const suite = await freeze(key('server'));
    for (const candidate of [
      { kind: 'naive', mae: 0 },
      { kind: 'oracle' },
      { kind: 'seasonal_naive', season: 1 },
      null,
    ]) {
      await expectDomain(
        evaluateForecaster(runtimePool, access(shop, shop.owner), { suiteId: suite.suiteId, candidate }),
        'invalid_candidate',
      );
    }
    await expectDomain(
      evaluateForecaster(runtimePool, access(shop, shop.owner), { suiteId: 'not-a-uuid', candidate: SEASONAL }),
      'suite_not_found',
    );
  });

  it('allows owners and managers only', async () => {
    const k = key('roles');
    const suite = await freeze(k);
    const decision = await evaluateForecaster(runtimePool, access(shop, shop.manager), {
      suiteId: suite.suiteId,
      candidate: SEASONAL,
    });
    for (const who of [shop.operator, shop.customer]) {
      const a = access(shop, who);
      await expectDomain(
        createForecastSuite(runtimePool, a, { suiteKey: key('r'), series: seasonal(), horizon: 4, folds: 3 }),
        'permission_denied',
      );
      await expectDomain(
        evaluateForecaster(runtimePool, a, { suiteId: suite.suiteId, candidate: SEASONAL }),
        'permission_denied',
      );
      await expectDomain(approvePromotion(runtimePool, a, { decisionId: decision.decisionId }), 'permission_denied');
      await expectDomain(rollbackPromotion(runtimePool, a, { suiteKey: k }), 'permission_denied');
      await expectDomain(getActiveForecaster(runtimePool, a, { suiteKey: k }), 'permission_denied');
    }
    expect((await getActiveForecaster(runtimePool, access(shop, shop.owner), { suiteKey: k })).version).toBe(0);
  });

  it("keeps one workspace away from another one's suites, decisions and active subject", async () => {
    const k = key('tenant');
    const suite = await freeze(k);
    const decision = await evaluateForecaster(runtimePool, access(shop, shop.owner), {
      suiteId: suite.suiteId,
      candidate: SEASONAL,
    });
    await approvePromotion(runtimePool, access(shop, shop.owner), { decisionId: decision.decisionId });
    const foreign = access(other, other.owner);
    await expectDomain(
      evaluateForecaster(runtimePool, foreign, { suiteId: suite.suiteId, candidate: SEASONAL }),
      'suite_not_found',
    );
    await expectDomain(
      approvePromotion(runtimePool, foreign, { decisionId: decision.decisionId }),
      'decision_not_found',
    );
    expect((await getActiveForecaster(runtimePool, foreign, { suiteKey: k })).version).toBe(0);
    await expectDomain(rollbackPromotion(runtimePool, foreign, { suiteKey: k }), 'nothing_to_roll_back');
    const seen = await withWorkspace(runtimePool, foreign, (tx) =>
      tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.eval_suites WHERE suite_key = $1`, [k]),
    );
    expect(seen.rows[0]?.n).toBe(0);
  });

  it('keeps the evidence append-only', async () => {
    const suite = await freeze(key('append'));
    await evaluateForecaster(runtimePool, access(shop, shop.owner), { suiteId: suite.suiteId, candidate: SEASONAL });
    for (const table of ['eval_suites', 'eval_runs', 'eval_decisions']) {
      await expect(
        withWorkspace(runtimePool, access(shop, shop.owner), (tx) =>
          tx.query(`UPDATE app.${table} SET created_at = now() WHERE workspace_id = $1`, [shop.org.workspaceId]),
        ),
      ).rejects.toThrow();
      await expect(
        withWorkspace(runtimePool, access(shop, shop.owner), (tx) =>
          tx.query(`DELETE FROM app.${table} WHERE workspace_id = $1`, [shop.org.workspaceId]),
        ),
      ).rejects.toThrow();
    }
  });
});
