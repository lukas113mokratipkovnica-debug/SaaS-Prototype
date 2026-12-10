// F5 agent health and quarantine against a real PostgreSQL as the runtime role: how an assistant's
// finished tasks end decides a deterministic verdict; a recommended quarantine is applied in one
// audited transaction; owners and managers only; one workspace never sees another's assistants.
// SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import type { AgentProfile } from '@saas/intel-workforce';
import {
  assessAgentHealth,
  createProfile,
  listProfiles,
  quarantineIfUnhealthy,
  setProfileStatus,
} from '@saas/intel-workforce';
import { DomainError } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from '../f3/fixtures.js';
import { resolveActor, runtimePool, seedOrg } from '../f3/fixtures.js';
import { tools } from '../f4/fixtures.js';

interface Shop {
  org: Org;
  ownerId: string;
  managerId: string;
  operatorId: string;
  customerId: string;
}

const access = (shop: Shop, userId: string) => ({
  userId,
  workspaceId: shop.org.workspaceId,
  correlationId: `f5-${randomUUID().slice(0, 8)}`,
});

async function build(label: string): Promise<Shop> {
  const org = await seedOrg(label, { owner: 'owner', manager: 'manager', operator: 'operator', customer: 'customer' });
  const id = async (key: string) => (await resolveActor(org, key)).userId;
  return {
    org,
    ownerId: await id('owner'),
    managerId: await id('manager'),
    operatorId: await id('operator'),
    customerId: await id('customer'),
  };
}

async function newProfile(shop: Shop, name: string): Promise<AgentProfile> {
  return createProfile(runtimePool, tools, access(shop, shop.ownerId), {
    name,
    purpose: 'Health test assistant',
    tier: 1,
    autonomy: 'bounded_autonomous',
    visibility: 'shared',
    allowedTools: ['tasks.create@1'],
    routeClass: 'deterministic',
    maxToolCalls: 5,
  });
}

/** Finished tasks for a profile, written as the runtime role under the workspace context. */
async function seedTasks(
  shop: Shop,
  profileId: string,
  counts: { succeeded?: number; failed?: number; denied?: number },
  finishedMinutesAgo = 1,
): Promise<void> {
  const actor = await resolveActor(shop.org, 'owner');
  await withWorkspace(runtimePool, access(shop, shop.ownerId), async (tx) => {
    for (const [status, n] of Object.entries(counts)) {
      for (let i = 0; i < n; i++) {
        await tx.query(
          `INSERT INTO app.agent_tasks (tenant_id, workspace_id, id, profile_id, initiator_user_id, dedup_key, kind, input,
                                         status, deadline_at, correlation_id, retain_until, finished_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'deterministic', '{}'::jsonb, $7, now() + interval '1 hour', 'f5-health-test',
                   now() + interval '30 days', now() - make_interval(mins => $8))`,
          [
            actor.tenantId,
            shop.org.workspaceId,
            randomUUID(),
            profileId,
            shop.ownerId,
            `seed-${randomUUID()}`,
            status,
            finishedMinutesAgo,
          ],
        );
      }
    }
  });
}

async function statusOf(shop: Shop, profileId: string): Promise<string | undefined> {
  const list = await listProfiles(runtimePool, access(shop, shop.ownerId));
  return list.find((p) => p.id === profileId)?.status;
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

describe('F5 agent health and quarantine', () => {
  let shop: Shop;
  let other: Shop;
  beforeAll(async () => {
    shop = await build('f5-health-a');
    other = await build('f5-health-b');
  });
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });

  it('reports insufficient data for an assistant with no finished tasks', async () => {
    const p = await newProfile(shop, 'Idle');
    const r = await assessAgentHealth(runtimePool, access(shop, shop.ownerId), { profileId: p.id });
    expect(r.verdict).toBe('insufficient_data');
    expect(r.sample.total).toBe(0);
    expect(r.profileStatus).toBe('active');
  });

  it('leaves a healthy assistant active', async () => {
    const p = await newProfile(shop, 'Healthy');
    await seedTasks(shop, p.id, { succeeded: 9, failed: 1 });
    const out = await quarantineIfUnhealthy(runtimePool, access(shop, shop.managerId), { profileId: p.id });
    expect(out).toMatchObject({ quarantined: false, reason: 'not_recommended' });
    expect(out.report.verdict).toBe('healthy');
    expect(await statusOf(shop, p.id)).toBe('active');
  });

  it('quarantines an assistant whose tasks the guard keeps refusing, with an audit record, once', async () => {
    const p = await newProfile(shop, 'Hostile');
    await seedTasks(shop, p.id, { succeeded: 2, denied: 4 });
    const out = await quarantineIfUnhealthy(runtimePool, access(shop, shop.managerId), { profileId: p.id });
    expect(out.quarantined).toBe(true);
    expect(out.report.reasons).toContain('denial_rate');
    expect(await statusOf(shop, p.id)).toBe('quarantined');
    const audit = await withWorkspace(runtimePool, access(shop, shop.ownerId), (tx) =>
      tx.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM app.audit_events WHERE workspace_id = $1 AND target_id = $2 AND action = 'agent_profile.status_changed'`,
        [shop.org.workspaceId, p.id],
      ),
    );
    expect(audit.rows.length).toBe(1);
    expect(audit.rows[0]?.metadata).toMatchObject({ status: 'quarantined', trigger: 'health', denied: 4, total: 6 });
    const again = await quarantineIfUnhealthy(runtimePool, access(shop, shop.managerId), { profileId: p.id });
    expect(again).toMatchObject({ quarantined: false, reason: 'not_active' });
  });

  it('needs a different owner or manager to release a health quarantine', async () => {
    const p = await newProfile(shop, 'Needs second pair of eyes');
    await seedTasks(shop, p.id, { succeeded: 1, denied: 5 });
    await quarantineIfUnhealthy(runtimePool, access(shop, shop.managerId), { profileId: p.id });
    const row = await withWorkspace(runtimePool, access(shop, shop.ownerId), (tx) =>
      tx.query<{ version: number }>(`SELECT version FROM app.agent_profiles WHERE workspace_id = $1 AND id = $2`, [
        shop.org.workspaceId,
        p.id,
      ]),
    );
    const version = row.rows[0]?.version ?? 0;
    const same = await setProfileStatus(runtimePool, access(shop, shop.managerId), {
      profileId: p.id,
      status: 'active',
      expectedVersion: version,
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(same).toBeInstanceOf(DomainError);
    expect((same as DomainError).code).toBe('independent_release_required');
    expect(await statusOf(shop, p.id)).toBe('quarantined');
    const released = await setProfileStatus(runtimePool, access(shop, shop.ownerId), {
      profileId: p.id,
      status: 'active',
      expectedVersion: version,
    });
    expect(released.status).toBe('active');
    // The marker is cleared: the same member may quarantine and release by hand afterwards.
    const manual = await setProfileStatus(runtimePool, access(shop, shop.managerId), {
      profileId: p.id,
      status: 'quarantined',
      expectedVersion: released.version,
    });
    const back = await setProfileStatus(runtimePool, access(shop, shop.managerId), {
      profileId: p.id,
      status: 'active',
      expectedVersion: manual.version,
    });
    expect(back.status).toBe('active');
  });

  it('applies quarantine exactly once under concurrent calls', async () => {
    const p = await newProfile(shop, 'Racy');
    await seedTasks(shop, p.id, { failed: 6 });
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        quarantineIfUnhealthy(runtimePool, access(shop, shop.ownerId), { profileId: p.id }),
      ),
    );
    expect(results.filter((r) => r.quarantined).length).toBe(1);
    expect(await statusOf(shop, p.id)).toBe('quarantined');
  });

  it('ignores tasks older than the window', async () => {
    const p = await newProfile(shop, 'Old trouble');
    await seedTasks(shop, p.id, { failed: 8 }, 180);
    const r = await assessAgentHealth(runtimePool, access(shop, shop.ownerId), { profileId: p.id, windowMinutes: 60 });
    expect(r.verdict).toBe('insufficient_data');
    const wide = await assessAgentHealth(runtimePool, access(shop, shop.ownerId), {
      profileId: p.id,
      windowMinutes: 600,
    });
    expect(wide.verdict).toBe('quarantine_recommended');
  });

  it('refuses operators and customers', async () => {
    const p = await newProfile(shop, 'Guarded');
    await seedTasks(shop, p.id, { failed: 6 });
    for (const who of [shop.operatorId, shop.customerId]) {
      await expectCode(assessAgentHealth(runtimePool, access(shop, who), { profileId: p.id }), 'permission_denied');
      await expectCode(quarantineIfUnhealthy(runtimePool, access(shop, who), { profileId: p.id }), 'permission_denied');
    }
    expect(await statusOf(shop, p.id)).toBe('active');
  });

  it("never shows or changes another workspace's assistant", async () => {
    const p = await newProfile(shop, 'Private to A');
    await seedTasks(shop, p.id, { failed: 6 });
    await expectCode(
      assessAgentHealth(runtimePool, access(other, other.ownerId), { profileId: p.id }),
      'agent_profile_not_found',
    );
    await expectCode(
      quarantineIfUnhealthy(runtimePool, access(other, other.ownerId), { profileId: p.id }),
      'agent_profile_not_found',
    );
    expect(await statusOf(shop, p.id)).toBe('active');
  });

  it('rejects an invalid window', async () => {
    const p = await newProfile(shop, 'Window');
    for (const windowMinutes of [0, 4, 10081, 1.5]) {
      await expectCode(
        assessAgentHealth(runtimePool, access(shop, shop.ownerId), { profileId: p.id, windowMinutes }),
        'invalid_window',
      );
    }
  });
});
