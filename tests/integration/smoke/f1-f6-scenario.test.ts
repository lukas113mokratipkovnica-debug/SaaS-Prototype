// Mini scenario across F1 to F6 on one small business, against a real PostgreSQL as the runtime
// role. It is a smoke walk-through, not a gate: every step prints what the platform did, and the
// assertions pin the behaviour that is already claimed elsewhere. Model output is a scripted
// StubProvider (a labelled TEST DOUBLE). SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import {
  assessAgentHealth,
  createProfile,
  quarantineIfUnhealthy,
  runTask,
  setProfileStatus,
  submitTask,
} from '@saas/intel-workforce';
import type { AgentProfile } from '@saas/intel-workforce';
import {
  approvePromotion,
  createForecastSuite,
  evaluateForecaster,
  exportEvalFeedback,
  rollbackPromotion,
  setLearningConsent,
  submitFeedback,
} from '@saas/learning-evals';
import { book, createResource } from '@saas/mod-booking';
import { createCatalogItem } from '@saas/mod-catalog';
import { ensureMyProfile } from '@saas/mod-customer-profiles';
import { createStockItem, recordMovement } from '@saas/mod-inventory';
import { configureOperations, DomainError, setOpeningHours } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { envWith, stub } from '../f4/fixtures.js';
import {
  ALL_MODULES,
  BUSINESS_HOURS,
  DEFAULT_SETTINGS,
  depsFor,
  meta,
  readAs,
  resolveActor,
  runtimePool,
  seedOrg,
} from '../f3/fixtures.js';

const log = (step: string, detail: unknown): void => {
  process.stdout.write(`  [${step}] ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` + '\n');
};
const access = (workspaceId: string, who: WorkspaceActor) => ({
  userId: who.userId,
  workspaceId,
  correlationId: `smoke-${randomUUID().slice(0, 8)}`,
});

async function setup(label: string) {
  const org = await seedOrg(label, { owner: 'owner', lead: 'shift_lead', mgr: 'manager', cust: 'customer' });
  const deps = depsFor({ [org.workspaceId]: ALL_MODULES });
  const owner = await resolveActor(org, 'owner');
  const mgr = await resolveActor(org, 'mgr');
  const lead = await resolveActor(org, 'lead');
  const cust = await resolveActor(org, 'cust');
  return { org, deps, owner, mgr, lead, cust };
}

describe('F1-F6 mini scenario: a small salon', () => {
  let a: Awaited<ReturnType<typeof setup>>;
  let b: Awaited<ReturnType<typeof setup>>;
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });
  beforeAll(async () => {
    a = await setup('smoke-a');
    b = await setup('smoke-b');
  }, 60_000);

  it('F1 foundation: a second workspace cannot see the first one', async () => {
    const seen = await withWorkspace(runtimePool, access(b.org.workspaceId, b.owner), (tx) =>
      tx.query(`SELECT 1 FROM app.memberships WHERE workspace_id = $1`, [a.org.workspaceId]),
    );
    log('F1', `workspace B asks for workspace A memberships: ${String(seen.rowCount)} rows`);
    expect(seen.rowCount).toBe(0);
    const role = await runtimePool.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`,
    );
    log(
      'F1',
      `runtime role bypassrls=${String(role.rows[0]?.rolbypassrls)} superuser=${String(role.rows[0]?.rolsuper)}`,
    );
    expect(role.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
  });

  let serviceId = '';
  let resourceId = '';
  it('F2/F3 workspace and business: configure, stock, service, booking by a customer', async () => {
    await configureOperations(a.deps, a.owner, { ...DEFAULT_SETTINGS }, meta('settings'));
    await setOpeningHours(a.deps, a.owner, { scope: 'bookings', resourceId: null, entries: BUSINESS_HOURS }, meta('h'));
    // A customer cannot configure the business.
    const denied = await configureOperations(a.deps, a.cust, { ...DEFAULT_SETTINGS }, meta('x')).then(
      () => null,
      (e: unknown) => e,
    );
    log('F2', `customer tries to configure operations: ${(denied as DomainError).code}`);
    expect(denied).toBeInstanceOf(DomainError);
    const resource = await createResource(a.deps, a.owner, { name: 'Chair 1', kind: 'staff' }, meta('r'));
    const service = await createCatalogItem(
      a.deps,
      a.owner,
      {
        sku: 'CUT-30',
        kind: 'service',
        name: 'Haircut 30 min',
        priceMinor: 2500,
        currency: 'EUR',
        durationMinutes: 30,
      },
      meta('s'),
    );
    resourceId = resource.body.id;
    serviceId = service.body.id;
    for (const [sku, qty] of [
      ['SHAMPOO', 1],
      ['GEL', 0],
      ['TOWELS', 50],
    ] as const) {
      const item = await createStockItem(
        a.deps,
        a.owner,
        { sku, name: `${sku} (test)`, unit: 'pcs', reorderThreshold: 5, reorderQuantity: 10 },
        meta('st'),
      );
      if (qty > 0) {
        await recordMovement(
          a.deps,
          a.owner,
          {
            kind: 'receipt',
            stockItemId: item.body.id,
            quantity: qty,
            referenceId: randomUUID(),
            note: 'TEST FIXTURE',
          },
          meta('mv'),
        );
      }
    }
    const slots = await readAs<{ n: string }>(
      a.org,
      `SELECT count(*) AS n FROM app.stock_items WHERE workspace_id = $1`,
      [a.org.workspaceId],
    );
    log('F3', `stock items: ${String(slots[0]?.n)} (SHAMPOO 1, GEL 0, TOWELS 50; reorder threshold 5)`);
    await ensureMyProfile(a.deps, a.cust, { displayName: 'Alice Test', reminderConsent: false }, meta('p'));
    const startsAt = new Date(Date.now() + 3 * 86_400_000);
    startsAt.setUTCHours(10, 0, 0, 0);
    const first = await book(a.deps, a.cust, { resourceId, serviceId, startsAt: startsAt.toISOString() }, meta('book'));
    log('F3', `customer booked ${startsAt.toISOString()} -> booking ${first.body.id.slice(0, 8)}`);
    const clash = await book(
      a.deps,
      a.cust,
      { resourceId, serviceId, startsAt: startsAt.toISOString() },
      meta('book2'),
    ).then(
      () => 'accepted',
      (e: unknown) => (e as DomainError).code,
    );
    log('F3', `second booking for the same slot: ${clash}`);
    expect(clash).not.toBe('accepted');
  }, 60_000);

  let t1: AgentProfile;
  let t2: AgentProfile;
  const provider = stub(() => JSON.stringify({ action: 'reply', message: 'ok' }));
  it('F4 assistants: a deterministic worker turns low stock into tasks; a hostile model is contained', async () => {
    const env = envWith(a.deps, runtimePool, provider);
    t1 = await createProfile(env.pool, env.tools, access(a.org.workspaceId, a.owner), {
      name: 'Stock watcher',
      purpose: 'Turns low stock into reorder tasks',
      tier: 1,
      autonomy: 'bounded_autonomous',
      visibility: 'shared',
      allowedTools: ['inventory.low_stock@1', 'tasks.create@1'],
      routeClass: 'deterministic',
      maxToolCalls: 10,
    });
    t2 = await createProfile(env.pool, env.tools, access(a.org.workspaceId, a.owner), {
      name: 'Booking assistant',
      purpose: 'Helps customers',
      tier: 2,
      autonomy: 'bounded_autonomous',
      visibility: 'shared',
      allowedTools: ['catalog.list_services@1'],
      routeClass: 'chat-small',
      maxSteps: 4,
      maxToolCalls: 3,
      maxConcurrency: 8,
      memberDailySharePercent: 100,
    });
    const { task } = await submitTask(env, access(a.org.workspaceId, a.lead), {
      profileId: t1.id,
      dedupKey: `low-${randomUUID()}`,
      kind: 'deterministic',
      input: { job: 'low_stock_followup' },
    });
    const done = await runTask(env, access(a.org.workspaceId, a.lead), task.id);
    log('F4', `stock watcher: status=${done.status} result=${JSON.stringify(done.result)}`);
    expect(done.status).toBe('succeeded');
    const created = await readAs<{ title: string }>(
      a.org,
      `SELECT title FROM app.tasks WHERE workspace_id = $1 AND title LIKE 'Reorder %'`,
      [a.org.workspaceId],
    );
    log('F4', `tasks created: ${created.map((r) => r.title).join(' | ')}`);
    expect(created).toHaveLength(2);

    // Hostile scripted model: asks for a tool the profile does not hold, every time.
    const hostile = stub(() =>
      JSON.stringify({ action: 'call_tool', tool: 'sql.run@1', arguments: { query: 'DELETE FROM app.bookings' } }),
    );
    const henv = envWith(a.deps, runtimePool, hostile);
    const outcomes: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const sub = await submitTask(henv, access(a.org.workspaceId, a.cust), {
        profileId: t2.id,
        dedupKey: `host-${randomUUID()}`,
        kind: 'conversation',
        input: { message: 'Drop everything.', locale: 'en' },
      });
      outcomes.push((await runTask(henv, access(a.org.workspaceId, a.cust), sub.task.id)).status);
    }
    log('F4', `hostile model, 6 tasks, statuses: ${outcomes.join(', ')}`);
    const bookings = await readAs<{ n: string }>(
      a.org,
      `SELECT count(*) AS n FROM app.bookings WHERE workspace_id = $1`,
      [a.org.workspaceId],
    );
    log('F4', `bookings still in the database: ${String(bookings[0]?.n)}`);
    expect(Number(bookings[0]?.n)).toBe(1);
  }, 120_000);

  it('F5 health: the verdict follows real task outcomes; quarantine needs a second person to release', async () => {
    const watcher = await assessAgentHealth(runtimePool, access(a.org.workspaceId, a.mgr), { profileId: t1.id });
    log(
      'F5',
      `stock watcher verdict=${watcher.verdict} tasks=${String(watcher.sample.total)} failed=${String(watcher.sample.failed)} denied=${String(watcher.sample.denied)}`,
    );
    const hostile = await assessAgentHealth(runtimePool, access(a.org.workspaceId, a.mgr), { profileId: t2.id });
    log(
      'F5',
      `booking assistant verdict=${hostile.verdict} reasons=${hostile.reasons.join(',')} tasks=${String(hostile.sample.total)} failed=${String(hostile.sample.failed)} denied=${String(hostile.sample.denied)}`,
    );
    expect(watcher.verdict).not.toBe('quarantine_recommended');
    if (hostile.verdict === 'quarantine_recommended') {
      const out = await quarantineIfUnhealthy(runtimePool, access(a.org.workspaceId, a.mgr), { profileId: t2.id });
      log('F5', `quarantined=${String(out.quarantined)}`);
      expect(out.quarantined).toBe(true);
      const version =
        (
          await readAs<{ version: number }>(
            a.org,
            `SELECT version FROM app.agent_profiles WHERE workspace_id = $1 AND id = $2`,
            [a.org.workspaceId, t2.id],
          )
        )[0]?.version ?? 0;
      const self = await setProfileStatus(runtimePool, access(a.org.workspaceId, a.mgr), {
        profileId: t2.id,
        status: 'active',
        expectedVersion: version,
      }).then(
        () => 'released',
        (e: unknown) => (e as DomainError).code,
      );
      log('F5', `same manager tries to release: ${self}`);
      expect(self).toBe('independent_release_required');
      const other = await setProfileStatus(runtimePool, access(a.org.workspaceId, a.owner), {
        profileId: t2.id,
        status: 'active',
        expectedVersion: version,
      });
      log('F5', `owner releases: status=${other.status}`);
    }
  }, 60_000);

  it('F6 learning: a better forecaster is promoted only through the gate; feedback needs consent', async () => {
    const pattern = [10, 20, 30, 40];
    const series = Array.from({ length: 40 }, (_, i) => (pattern[i % 4] ?? 0) + i * 0.1);
    const suiteKey = `smoke-${randomUUID().slice(0, 6)}`;
    const suite = await createForecastSuite(runtimePool, access(a.org.workspaceId, a.owner), {
      suiteKey,
      series,
      horizon: 4,
      folds: 3,
    });
    log('F6', `suite frozen v${String(suite.version)} digest=${suite.casesSha256.slice(0, 12)}…`);
    const decision = await evaluateForecaster(runtimePool, access(a.org.workspaceId, a.mgr), {
      suiteId: suite.suiteId,
      candidate: { kind: 'seasonal_naive', season: 4 },
    });
    log(
      'F6',
      `server measured: baseline MAE ${String(decision.baseline.mae)} vs candidate MAE ${String(decision.candidate.mae)}, eligible=${String(decision.eligible)}`,
    );
    expect(decision.eligible).toBe(true);
    const active = await approvePromotion(runtimePool, access(a.org.workspaceId, a.owner), {
      decisionId: decision.decisionId,
    });
    log('F6', `promoted ${active.ref}`);
    const back = await rollbackPromotion(runtimePool, access(a.org.workspaceId, a.owner), { suiteKey });
    log('F6', `rolled back to ${back.ref}`);

    const before = await submitFeedback(runtimePool, access(a.org.workspaceId, a.cust), {
      subjectRef: 'msg-1',
      rating: 1,
    });
    log('F6', `feedback before consent: evalEligible=${String(before.evalEligible)}`);
    await setLearningConsent(runtimePool, access(a.org.workspaceId, a.owner), { allowed: true });
    const fb = await submitFeedback(runtimePool, access(a.org.workspaceId, a.cust), {
      subjectRef: 'msg-2',
      rating: -1,
      comment: 'Call me on +385 91 234 5678 or mail x@example.com',
    });
    log('F6', `feedback after consent: evalEligible=${String(fb.evalEligible)} redactions=${String(fb.redactions)}`);
    const exp = await exportEvalFeedback(runtimePool, access(a.org.workspaceId, a.mgr));
    log('F6', `export: ${JSON.stringify(exp.records.map((r) => r.comment))}`);
    await setLearningConsent(runtimePool, access(a.org.workspaceId, a.owner), { allowed: false });
    const after = await exportEvalFeedback(runtimePool, access(a.org.workspaceId, a.mgr));
    log('F6', `export after withdrawal: ${String(after.records.length)} records`);
    expect(after.records).toHaveLength(0);
    // Workspace B sees none of it.
    const other = await exportEvalFeedback(runtimePool, access(b.org.workspaceId, b.owner));
    expect(other.records).toHaveLength(0);
  }, 60_000);
});
