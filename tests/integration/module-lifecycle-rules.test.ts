// F2 lifecycle rules found missing in the slice 2–5 review (docs/plans/f2/REVIEW-slices-2-5.md), against
// the real database: enable checks dependencies, a retired module is reinstalled under upgrade rules,
// grants follow the installed version, only an active workspace is entitled, and self-service
// provisioning cannot pick a pre-release plan or take a used id or slug.
// Requires a bootstrapped and migrated PostgreSQL (docs/HANDOFF.md). Fails, never skips, without it.
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { withContext } from '@saas/db';
import { contextScope } from '@saas/execution';
import type { CatalogStatus } from '@saas/module-sdk';
import { EXAMPLE_MANIFEST, EXAMPLE_TEMPLATE } from '@saas/module-sdk';
import {
  configureModule,
  installModules,
  isEntitled,
  ModuleError,
  syncRegistry,
  TAXONOMY_ROOTS,
  transitionModule,
  upgradeModule,
} from '@saas/modules';
import { ProvisioningError, provisioningStatus, provisionWorkspace, retryProvisioning } from '@saas/provisioning';
import { memberCommandScope } from '@saas/api';
import { afterAll, describe, expect, it } from 'vitest';
import type { Org } from './f3/fixtures.js';
import { readAs, resolveActor, runtimePool, seedOrg } from './f3/fixtures.js';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).`);
  return value;
}

const migrator = new pg.Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 2 });

afterAll(async () => {
  await migrator.end();
});

const tag = randomBytes(4).toString('hex');
const capability = `capability.lr${tag}`;
const industry = `industry.lr${tag}`;
const base = `mod.lr${tag}-base`;
const dep = `mod.lr${tag}-dep`;
const old = `mod.lr${tag}-old`;
const planStd = `plan-lr${tag}`;
const planPre = `plan-lr1${tag}`;
const templateId = `tpl.lr${tag}`;

interface Spec {
  id: string;
  version: string;
  status?: CatalogStatus;
  requires?: { module: string; range: string }[];
  /** Operator grants of this version; the example manifest grants `reminders.read`. */
  operatorGrants?: string[];
}

function manifest(spec: Spec): unknown {
  const m = structuredClone(EXAMPLE_MANIFEST);
  const status = spec.status ?? 'available';
  return {
    ...m,
    identity: {
      ...m.identity,
      id: spec.id,
      name: spec.id,
      version: spec.version,
      category: capability,
      industries: ['*'],
      status,
    },
    policy: {
      ...m.policy,
      defaultGrants: { ...m.policy.defaultGrants, operator: spec.operatorGrants ?? ['reminders.read'] },
    },
    dependencies: {
      ...m.dependencies,
      requires: spec.requires ?? [],
      conflicts: [],
      capabilities: { provides: [capability], requires: [] },
    },
    governance: {
      ...m.governance,
      securityReview: status === 'available' ? 'passed' : 'none',
      testEvidence: ['tests/integration/module-lifecycle-rules.test.ts'],
    },
  };
}

await withContext(migrator, {}, (tx) =>
  syncRegistry(
    tx,
    {
      taxonomy: [
        ...TAXONOMY_ROOTS,
        { key: capability, kind: 'capability', label: 'Test capability', description: 'Lifecycle rule tests.' },
        { key: industry, kind: 'industry', label: 'Test industry', description: 'Lifecycle rule tests.' },
      ],
      modules: [
        manifest({ id: base, version: '0.1.0' }),
        manifest({ id: base, version: '0.2.0', operatorGrants: [] }),
        manifest({ id: base, version: '1.0.0' }),
        manifest({ id: dep, version: '0.1.0', requires: [{ module: base, range: '>=0.1.0 <1.0.0' }] }),
        manifest({ id: old, version: '0.1.0' }),
      ],
      templates: [
        {
          ...structuredClone(EXAMPLE_TEMPLATE),
          id: templateId,
          version: '0.1.0',
          name: templateId,
          industries: [industry],
          status: 'available',
          modules: [{ module: base, range: '^0.1.0', config: {} }],
          roleProfiles: [{ key: 'owner', role: 'owner', label: 'Owner' }],
          assistantProfiles: [],
          navigation: [],
        },
      ],
      plans: [
        {
          key: planStd,
          name: 'Standard',
          preReleaseAllowed: false,
          modules: [base, dep, old],
          quotas: { active_modules: 5 },
        },
        {
          key: planPre,
          name: 'Pilot',
          preReleaseAllowed: true,
          modules: [base, dep, old],
          quotas: { active_modules: 5 },
        },
      ],
    },
    'local',
  ),
);

async function subscribed(label: string) {
  const org = await seedOrg(`lr-${label}-${tag}`, { owner: 'owner' });
  await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
    tx.query(`INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, 'active')`, [
      org.tenantId,
      planStd,
    ]),
  );
  const owner = await resolveActor(org, 'owner');
  const scope = contextScope(runtimePool, {
    tenantId: org.tenantId,
    workspaceId: org.workspaceId,
    userId: owner.userId,
  });
  return { org, owner, scope };
}

async function refusal(promise: Promise<unknown>): Promise<ModuleError | ProvisioningError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ModuleError || error instanceof ProvisioningError) return error;
    throw error;
  }
  throw new Error('expected a refusal, but the command succeeded');
}

let n = 0;
const cmd = () => ({ idempotencyKey: `lr-${tag}-${String(++n)}`, correlationId: `corr-lr-${String(n)}` });

async function installation(org: Org, moduleId: string) {
  const rows = await readAs<{
    module_version: string;
    status: string;
    config: unknown;
    grants: Record<string, string[]>;
  }>(org, `SELECT module_version, status, config, grants FROM app.module_installations WHERE module_id = $1`, [
    moduleId,
  ]);
  return rows[0];
}

describe('module lifecycle rules', () => {
  it('refuses to enable a module while a module it requires is disabled or retired', async () => {
    const { org, owner, scope } = await subscribed('a');
    await installModules(scope, owner, { ...cmd(), modules: [{ module: dep }] });
    await transitionModule(scope, owner, { ...cmd(), module: dep, action: 'disable' });
    await transitionModule(scope, owner, { ...cmd(), module: base, action: 'disable' });

    const whileDisabled = await refusal(transitionModule(scope, owner, { ...cmd(), module: dep, action: 'enable' }));
    expect(whileDisabled.code).toBe('invalid_transition');
    expect((await installation(org, dep))?.status).toBe('disabled');

    await transitionModule(scope, owner, { ...cmd(), module: base, action: 'retire' });
    const whileRetired = await refusal(transitionModule(scope, owner, { ...cmd(), module: dep, action: 'enable' }));
    expect(whileRetired.code).toBe('invalid_transition');

    // Install brings the dependency back first; then the dependent may run again.
    await installModules(scope, owner, { ...cmd(), modules: [{ module: dep }] });
    expect((await installation(org, dep))?.status).toBe('active');
    expect((await installation(org, base))?.status).toBe('active');
  });

  it('reinstalls a retired module under the upgrade rules: no major jump, overrides carried, grants of the new version', async () => {
    const { org, owner, scope } = await subscribed('b');
    await installModules(scope, owner, { ...cmd(), modules: [{ module: base, range: '^0.1.0' }] });
    await configureModule(scope, owner, { ...cmd(), module: base, overrides: { lead_time: 60 } });
    await transitionModule(scope, owner, { ...cmd(), module: base, action: 'retire' });

    // Unpinned, the resolver would pick 1.0.0: a major change over kept data is refused.
    const major = await refusal(installModules(scope, owner, { ...cmd(), modules: [{ module: base }] }));
    expect(major.code).toBe('plan_refused');
    expect((await installation(org, base))?.status).toBe('retired');

    await installModules(scope, owner, { ...cmd(), modules: [{ module: base, range: '>=0.2.0 <1.0.0' }] });
    const row = await installation(org, base);
    expect(row).toMatchObject({ module_version: '0.2.0', status: 'active', config: { lead_time: 60 } });
    expect(row?.grants.operator).toEqual([]);
  });

  it('moves grants to the new version on upgrade', async () => {
    const { org, owner, scope } = await subscribed('c');
    await installModules(scope, owner, { ...cmd(), modules: [{ module: base, range: '^0.1.0' }] });
    expect((await installation(org, base))?.grants.operator).toEqual(['reminders.read']);
    await upgradeModule(scope, owner, { ...cmd(), module: base, toVersion: '0.2.0' });
    const row = await installation(org, base);
    expect(row?.module_version).toBe('0.2.0');
    expect(row?.grants.operator).toEqual([]);
  });

  it('grants no entitlement in a workspace that is not active', async () => {
    const { org, owner, scope } = await subscribed('d');
    await installModules(scope, owner, { ...cmd(), modules: [{ module: base, range: '^0.1.0' }] });
    const entitled = () =>
      withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
        isEntitled(tx, org.workspaceId, base),
      );
    expect(await entitled()).toBe(true);
    await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
      tx.query(`UPDATE app.workspaces SET status = 'suspended' WHERE id = $1`, [org.workspaceId]),
    );
    expect(await entitled()).toBe(false);
  });

  it('refuses self-service provisioning with a pre-release plan and with a used slug, writing nothing', async () => {
    const org = await seedOrg(`lr-e-${tag}`, { owner: 'owner' });
    const input = (planKey: string, slug: string) => ({
      tenantId: org.tenantId,
      workspaceId: randomUUID(),
      ownerUserId: org.users.owner?.userId ?? '',
      slug,
      name: 'Operations',
      planKey,
      templateId,
      templateVersion: '0.1.0',
      correlationId: 'corr-lr-e',
    });

    const pilot = input(planPre, 'pilot');
    expect((await refusal(provisionWorkspace(runtimePool, pilot))).code).toBe('plan_not_selectable');
    const pilotRows = await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: pilot.workspaceId }, (tx) =>
      tx.query(`SELECT 1 FROM app.workspaces WHERE id = $1`, [pilot.workspaceId]),
    );
    expect(pilotRows.rows).toHaveLength(0);

    // seedOrg's workspace already uses the slug "main" in this tenant.
    const taken = input(planStd, 'main');
    expect((await refusal(provisionWorkspace(runtimePool, taken))).code).toBe('workspace_conflict');
    const subs = await readAs<{ n: number }>(org, `SELECT count(*)::int AS n FROM app.tenant_subscriptions`);
    expect(subs[0]?.n).toBe(0);
  });

  it('refuses to re-activate a disabled installation whose version was deprecated since', async () => {
    const { org, owner, scope } = await subscribed('f');
    await installModules(scope, owner, { ...cmd(), modules: [{ module: old }] });
    await transitionModule(scope, owner, { ...cmd(), module: old, action: 'disable' });
    await withContext(migrator, {}, (tx) =>
      syncRegistry(
        tx,
        { taxonomy: [], modules: [manifest({ id: old, version: '0.1.0', status: 'deprecated' })], templates: [] },
        'local',
      ),
    );
    const viaInstall = await refusal(installModules(scope, owner, { ...cmd(), modules: [{ module: old }] }));
    expect(viaInstall.code).toBe('not_entitled');
    const viaEnable = await refusal(transitionModule(scope, owner, { ...cmd(), module: old, action: 'enable' }));
    expect(viaEnable.code).toBe('not_entitled');
    expect((await installation(org, old))?.status).toBe('disabled');
  });

  it('lets only an owner of the workspace resume, retry or read its run, not an owner of another workspace', async () => {
    const org = await seedOrg(`lr-g-${tag}`, { owner: 'owner', other: 'owner' });
    const workspaceId = randomUUID();
    const start = (userId: string) =>
      provisionWorkspace(runtimePool, {
        tenantId: org.tenantId,
        workspaceId,
        ownerUserId: userId,
        slug: 'ops',
        name: 'Operations',
        planKey: planStd,
        templateId,
        templateVersion: '0.1.0',
        correlationId: 'corr-lr-g',
      });
    const run = await start(org.users.owner?.userId ?? '');
    expect(run.status).toBe('succeeded');

    // "other" owns the tenant's first workspace, but is not a member of this one.
    const otherId = org.users.other?.userId ?? '';
    expect((await refusal(start(otherId))).code).toBe('workspace_conflict');
    const ctx = { tenantId: org.tenantId, workspaceId, ownerUserId: otherId, correlationId: 'corr-lr-g2' };
    expect((await refusal(retryProvisioning(runtimePool, ctx))).code).toBe('not_found');
    expect((await refusal(provisioningStatus(runtimePool, ctx))).code).toBe('not_found');
  });

  it('lets a pilot tenant provision another workspace on its own plan and refuses another plan before writing', async () => {
    const org = await seedOrg(`lr-h-${tag}`, { owner: 'owner' });
    await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
      tx.query(`INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, 'active')`, [
        org.tenantId,
        planPre,
      ]),
    );
    const input = (planKey: string, slug: string) => ({
      tenantId: org.tenantId,
      workspaceId: randomUUID(),
      ownerUserId: org.users.owner?.userId ?? '',
      slug,
      name: 'Operations',
      planKey,
      templateId,
      templateVersion: '0.1.0',
      correlationId: 'corr-lr-h',
    });
    expect((await provisionWorkspace(runtimePool, input(planPre, 'pilot'))).status).toBe('succeeded');

    const mismatch = input(planStd, 'public');
    expect((await refusal(provisionWorkspace(runtimePool, mismatch))).code).toBe('plan_mismatch');
    const rows = await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: mismatch.workspaceId }, (tx) =>
      tx.query(`SELECT 1 FROM app.workspaces WHERE id = $1`, [mismatch.workspaceId]),
    );
    expect(rows.rows).toHaveLength(0);
  });
});

describe('module commands re-check the actor in their own transaction (review R2)', () => {
  /** Demote a member the way an owner would: revoke the active binding, then bind the new role. */
  async function demote(org: Org, userId: string, role: string): Promise<void> {
    await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId, userId }, async (tx) => {
      await tx.query(
        `UPDATE app.role_bindings SET revoked_at = now(), revoked_by = $2
          WHERE workspace_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
        [org.workspaceId, userId],
      );
      await tx.query(
        `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by)
         VALUES ($1, $2, $3, $4, $5, $4)`,
        [org.tenantId, org.workspaceId, randomUUID(), userId, role],
      );
    });
  }

  it('refuses a command from an owner demoted after the route resolved them, and runs it while unchanged', async () => {
    const { org, owner } = await subscribed('r2a');
    const access = { userId: owner.userId, workspaceId: org.workspaceId, correlationId: 'corr-r2' };
    await installModules(memberCommandScope(runtimePool, access, owner), owner, {
      ...cmd(),
      modules: [{ module: base, range: '^0.1.0' }],
    });
    expect((await installation(org, base))?.status).toBe('active');

    await demote(org, owner.userId, 'operator');
    // `owner` is the decision the route made before the demotion committed.
    await expect(
      transitionModule(memberCommandScope(runtimePool, access, owner), owner, {
        ...cmd(),
        module: base,
        action: 'disable',
      }),
    ).rejects.toMatchObject({ code: 'stale_role' });
    expect((await installation(org, base))?.status).toBe('active');

    // The demoted user's fresh actor is refused by the engine's own role check.
    const fresh = await resolveActor(org, 'owner');
    expect(fresh.role).toBe('operator');
    const forbidden = await refusal(
      transitionModule(memberCommandScope(runtimePool, access, fresh), fresh, {
        ...cmd(),
        module: base,
        action: 'disable',
      }),
    );
    expect(forbidden.code).toBe('forbidden');
  });

  it('refuses module commands for a suspended tenant, also on the provisioning path without a session', async () => {
    const { org, owner, scope } = await subscribed('r2b');
    await installModules(scope, owner, { ...cmd(), modules: [{ module: base, range: '^0.1.0' }] });
    const suspended = await withContext(
      runtimePool,
      { tenantId: org.tenantId, workspaceId: org.workspaceId, userId: owner.userId },
      (tx) => tx.query(`UPDATE app.tenants SET status = 'suspended' WHERE id = $1`, [org.tenantId]),
    );
    expect(suspended.rowCount).toBe(1);
    const access = { userId: owner.userId, workspaceId: org.workspaceId, correlationId: 'corr-r2b' };
    await expect(
      transitionModule(memberCommandScope(runtimePool, access, owner), owner, {
        ...cmd(),
        module: base,
        action: 'disable',
      }),
    ).rejects.toThrow();
    const refused = await refusal(transitionModule(scope, owner, { ...cmd(), module: base, action: 'disable' }));
    expect(refused.code).toBe('tenant_not_active');
    expect((await installation(org, base))?.status).toBe('active');
  });
});
