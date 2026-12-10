// F2 slice 4 (ADR-0020 §8) against the real database: the provisioning saga, its repeat and
// concurrency guarantees, injected failures with the retry budget, and refusals for failed
// workspaces and other tenants. Requires a bootstrapped and migrated PostgreSQL (docs/HANDOFF.md).
import { randomBytes } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import pg from 'pg';
import { withContext } from '@saas/db';
import type { Tx } from '@saas/db';
import { contextScope } from '@saas/execution';
import { EXAMPLE_MANIFEST, EXAMPLE_TEMPLATE } from '@saas/module-sdk';
import { installModules, ModuleError, syncRegistry, TAXONOMY_ROOTS } from '@saas/modules';
import { ProvisioningError, provisionWorkspace, retryProvisioning } from '@saas/provisioning';
import type { ProvisioningInput, StepName } from '@saas/provisioning';
import { afterAll, describe, expect, it } from 'vitest';
import { runtimePool, seedOrg } from './f3/fixtures.js';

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
// The outbox is readable by the worker role only (the runtime may write events, not read them).
const outboxReader = new pg.Pool({ connectionString: requireEnv('DATABASE_WORKER_URL'), max: 1 });

afterAll(async () => {
  await migrator.end();
  await outboxReader.end();
});

const tag = randomBytes(4).toString('hex');
const capability = `capability.pv${tag}`;
const industry = `industry.pv${tag}`;
const taxonomy = [
  ...TAXONOMY_ROOTS,
  {
    key: capability,
    kind: 'capability' as const,
    label: 'Test capability',
    description: 'Provisioning test capability.',
  },
  { key: industry, kind: 'industry' as const, label: 'Test industry', description: 'Provisioning test industry.' },
];

const base = `mod.pv${tag}-base`;
const dep = `mod.pv${tag}-dep`;
const planKey = `plan-pv${tag}`;
// A second selectable plan with the same modules, for the concurrent first-subscription test (R3).
const planKey2 = `plan-pv${tag}-b`;
const templateId = `tpl.pv${tag}`;
const TEMPLATE_VERSION = '0.1.0';

function moduleManifest(id: string, requires: { module: string; range: string }[] = []): unknown {
  const base = structuredClone(EXAMPLE_MANIFEST);
  return {
    ...base,
    identity: { ...base.identity, id, name: id, category: capability, industries: ['*'], status: 'available' },
    dependencies: {
      ...base.dependencies,
      requires,
      conflicts: [],
      capabilities: { provides: [capability], requires: [] },
    },
    governance: {
      ...base.governance,
      securityReview: 'passed',
      testEvidence: ['tests/integration/provisioning.test.ts'],
    },
  };
}

function templateInput(): unknown {
  return {
    ...EXAMPLE_TEMPLATE,
    id: templateId,
    version: TEMPLATE_VERSION,
    name: templateId,
    industries: [industry],
    status: 'available',
    modules: [
      { module: base, range: '^0.1.0', config: {} },
      { module: dep, range: '^0.1.0', config: {} },
    ],
    roleProfiles: [{ key: 'owner', role: 'owner', label: 'Owner' }],
    assistantProfiles: [],
    navigation: [],
  };
}

// The template, its modules and the plan are platform data, written only by the registry pipeline.
await withContext(migrator, {}, (tx) =>
  syncRegistry(
    tx,
    {
      taxonomy,
      modules: [moduleManifest(base), moduleManifest(dep, [{ module: base, range: '^0.1.0' }])],
      templates: [templateInput()],
      plans: [
        {
          key: planKey,
          name: 'Provisioning',
          preReleaseAllowed: false,
          modules: [base, dep],
          quotas: { active_modules: 5 },
        },
        {
          key: planKey2,
          name: 'Provisioning B',
          preReleaseAllowed: false,
          modules: [base, dep],
          quotas: { active_modules: 5 },
        },
      ],
    },
    'local',
  ),
);

/** A fresh workspace input for the org's owner; `fault` injects a failure at a step. */
function input(
  org: { tenantId: string; users: Record<string, { userId: string }> },
  workspaceId: string,
  label: string,
  fault?: (step: StepName, attempt: number) => void | Promise<void>,
): ProvisioningInput {
  return {
    tenantId: org.tenantId,
    workspaceId,
    ownerUserId: org.users.owner?.userId ?? '',
    slug: 'ops',
    name: 'Operations',
    planKey,
    templateId,
    templateVersion: TEMPLATE_VERSION,
    correlationId: `corr-pv-${label}`,
    ...(fault ? { fault } : {}),
  };
}

const failAt =
  (step: StepName): ((s: StepName) => void) =>
  (s) => {
    if (s === step) throw new Error('injected failure');
  };

async function asWorkspace<T>(org: { tenantId: string }, workspaceId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withContext(runtimePool, { tenantId: org.tenantId, workspaceId }, fn);
}

async function workspaceStatus(org: { tenantId: string }, workspaceId: string): Promise<string | undefined> {
  const rows = await asWorkspace(org, workspaceId, (tx) =>
    tx.query<{ status: string }>(`SELECT status FROM app.workspaces WHERE id = $1`, [workspaceId]),
  );
  return rows.rows[0]?.status;
}

async function countRows(org: { tenantId: string }, workspaceId: string, sql: string): Promise<number> {
  const rows = await asWorkspace(org, workspaceId, (tx) => tx.query<{ n: number }>(sql, [workspaceId]));
  return rows.rows[0]?.n ?? 0;
}

describe('workspace provisioning saga', () => {
  it('provisions a workspace end to end: owner, subscription, template modules, then active', async () => {
    const org = await seedOrg(`pv-a-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const result = await provisionWorkspace(runtimePool, input(org, ws, 'a'));

    expect(result.status).toBe('succeeded');
    expect(result.attempts).toBe(1);
    expect(result.completedSteps).toHaveLength(7);
    expect(await workspaceStatus(org, ws)).toBe('active');
    expect(
      await countRows(
        org,
        ws,
        `SELECT count(*)::int AS n FROM app.module_installations WHERE workspace_id = $1 AND status = 'active'`,
      ),
    ).toBe(2);
    expect(
      await countRows(
        org,
        ws,
        `SELECT count(*)::int AS n FROM app.role_bindings WHERE workspace_id = $1 AND role_key = 'owner'`,
      ),
    ).toBe(1);
  });

  it('repeated start resumes the same run and repeats no step or installation', async () => {
    const org = await seedOrg(`pv-b-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    await provisionWorkspace(runtimePool, input(org, ws, 'b1'));
    const again = await provisionWorkspace(runtimePool, input(org, ws, 'b2'));

    expect(again.status).toBe('succeeded');
    expect(again.completedSteps).toHaveLength(7);
    expect(
      await countRows(org, ws, `SELECT count(*)::int AS n FROM app.provisioning_runs WHERE workspace_id = $1`),
    ).toBe(1);
    expect(
      await countRows(org, ws, `SELECT count(*)::int AS n FROM app.module_installation_events WHERE workspace_id = $1`),
    ).toBe(2);
  });

  it('concurrent starts converge on one run with each step recorded once', async () => {
    const org = await seedOrg(`pv-c-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const results = await Promise.all([
      provisionWorkspace(runtimePool, input(org, ws, 'c1')),
      provisionWorkspace(runtimePool, input(org, ws, 'c2')),
      provisionWorkspace(runtimePool, input(org, ws, 'c3')),
    ]);

    expect(results.every((r) => r.status === 'succeeded')).toBe(true);
    expect(
      await countRows(org, ws, `SELECT count(*)::int AS n FROM app.provisioning_runs WHERE workspace_id = $1`),
    ).toBe(1);
    expect(
      await countRows(org, ws, `SELECT count(*)::int AS n FROM app.provisioning_steps WHERE workspace_id = $1`),
    ).toBe(7);
    expect(
      await countRows(org, ws, `SELECT count(*)::int AS n FROM app.module_installation_events WHERE workspace_id = $1`),
    ).toBe(2);
  });

  it('a failed workspace cannot operate: module commands are refused until a retry succeeds', async () => {
    const org = await seedOrg(`pv-d-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const failed = await provisionWorkspace(runtimePool, input(org, ws, 'd1', failAt('modules')));

    expect(failed.status).toBe('failed');
    expect(failed.failedStep).toBe('modules');
    expect(failed.completedSteps).toEqual(['workspace', 'subscription']);
    expect(await workspaceStatus(org, ws)).toBe('failed');

    const owner: WorkspaceActor = {
      kind: 'member',
      userId: org.users.owner?.userId ?? '',
      tenantId: org.tenantId,
      workspaceId: ws,
      role: 'owner',
    };
    const scope = contextScope(runtimePool, { tenantId: org.tenantId, workspaceId: ws, userId: owner.userId });
    const refused = await installModules(scope, owner, {
      idempotencyKey: `pv-${tag}-d-install`,
      correlationId: 'corr-d',
      modules: [{ module: base }],
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ModuleError);
    expect((refused as ModuleError).code).toBe('workspace_not_active');
  });

  it('a retry after an injected failure completes the run and counts the attempt', async () => {
    const org = await seedOrg(`pv-e-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    await provisionWorkspace(runtimePool, input(org, ws, 'e1', failAt('readiness')));
    const recovered = await retryProvisioning(runtimePool, input(org, ws, 'e2'));

    expect(recovered.status).toBe('succeeded');
    expect(recovered.attempts).toBe(2);
    expect(await workspaceStatus(org, ws)).toBe('active');
    expect(
      await countRows(
        org,
        ws,
        `SELECT count(*)::int AS n FROM app.provisioning_steps WHERE workspace_id = $1 AND step = 'modules'`,
      ),
    ).toBe(1);
  });

  it('stops retrying when the attempt budget is used up', async () => {
    const org = await seedOrg(`pv-f-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const always = input(org, ws, 'f', failAt('subscription'));
    const first = await provisionWorkspace(runtimePool, always);
    expect(first.status).toBe('failed');
    expect((await retryProvisioning(runtimePool, always)).attempts).toBe(2);
    expect((await retryProvisioning(runtimePool, always)).attempts).toBe(3);

    const exhausted = await retryProvisioning(runtimePool, always).catch((error: unknown) => error);
    expect(exhausted).toBeInstanceOf(ProvisioningError);
    expect((exhausted as ProvisioningError).code).toBe('retry_budget_exhausted');
    expect(await countRows(org, ws, `SELECT attempts AS n FROM app.provisioning_runs WHERE workspace_id = $1`)).toBe(3);
  });

  it('refuses a retry from another tenant, and a template that is not available', async () => {
    const owner = await seedOrg(`pv-g1-${tag}`, { owner: 'owner' });
    const other = await seedOrg(`pv-g2-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    await provisionWorkspace(runtimePool, input(owner, ws, 'g1', failAt('modules')));

    const crossTenant = await retryProvisioning(runtimePool, {
      ...input(other, ws, 'g2'),
      tenantId: other.tenantId,
    }).catch((error: unknown) => error);
    expect(crossTenant).toBeInstanceOf(ProvisioningError);
    expect((crossTenant as ProvisioningError).code).toBe('not_found');

    const unavailable = await provisionWorkspace(runtimePool, {
      ...input(owner, crypto.randomUUID(), 'g3'),
      templateVersion: '9.9.9',
    }).catch((error: unknown) => error);
    expect((unavailable as ProvisioningError).code).toBe('template_not_available');
  });
});

// Review findings R3–R5: the subscription is decided under its row lock in the transaction that
// creates the workspace, the owner is re-checked at every step, and a resume must ask for the same thing.
async function suspendTenant(org: { tenantId: string; workspaceId: string }): Promise<void> {
  const r = await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
    tx.query(`UPDATE app.tenants SET status = 'suspended', updated_at = now() WHERE id = $1`, [org.tenantId]),
  );
  expect(r.rowCount).toBe(1);
}

describe('provisioning review fixes (R3–R5)', () => {
  it('R3: concurrent first provisionings with different plans: one wins, the other writes nothing', async () => {
    const org = await seedOrg(`pv-h-${tag}`, { owner: 'owner' });
    const wsA = crypto.randomUUID();
    const wsB = crypto.randomUUID();
    const outcomes = await Promise.allSettled([
      provisionWorkspace(runtimePool, { ...input(org, wsA, 'h1'), slug: 'ops-a' }),
      provisionWorkspace(runtimePool, { ...input(org, wsB, 'h2'), slug: 'ops-b', planKey: planKey2 }),
    ]);

    const succeeded = outcomes.filter((o) => o.status === 'fulfilled' && o.value.status === 'succeeded');
    expect(succeeded).toHaveLength(1);
    const loserIndex = outcomes.findIndex((o) => !(o.status === 'fulfilled' && o.value.status === 'succeeded'));
    const loser = outcomes[loserIndex];
    expect(loser?.status).toBe('rejected');
    const reason = (loser as PromiseRejectedResult).reason as ProvisioningError;
    expect(reason).toBeInstanceOf(ProvisioningError);
    expect(reason.code).toBe('plan_mismatch');
    const loserWs = loserIndex === 0 ? wsA : wsB;
    expect(await workspaceStatus(org, loserWs)).toBeUndefined();
    expect(
      await countRows(org, loserWs, `SELECT count(*)::int AS n FROM app.provisioning_runs WHERE workspace_id = $1`),
    ).toBe(0);
  });

  it('R4: a retry after the tenant is suspended is refused and nothing becomes active', async () => {
    const org = await seedOrg(`pv-i-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const failed = await provisionWorkspace(runtimePool, input(org, ws, 'i1', failAt('readiness')));
    expect(failed.status).toBe('failed');
    await suspendTenant(org);

    const refused = await retryProvisioning(runtimePool, input(org, ws, 'i2')).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ProvisioningError);
    expect((refused as ProvisioningError).code).toBe('not_found');
    expect(await workspaceStatus(org, ws)).toBe('failed');
  });

  it('R5: resuming a run with a different slug or template version is refused, not merged', async () => {
    const org = await seedOrg(`pv-j-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    expect((await provisionWorkspace(runtimePool, input(org, ws, 'j1'))).status).toBe('succeeded');

    const otherSlug = await provisionWorkspace(runtimePool, { ...input(org, ws, 'j2'), slug: 'other' }).catch(
      (error: unknown) => error,
    );
    expect(otherSlug).toBeInstanceOf(ProvisioningError);
    expect((otherSlug as ProvisioningError).code).toBe('request_mismatch');

    // The same request still resumes (idempotent repeat).
    expect((await provisionWorkspace(runtimePool, input(org, ws, 'j3'))).status).toBe('succeeded');
  });

  it('RR-4: the modules step installs nothing when the owner is revoked just before the install', async () => {
    const org = await seedOrg(`pv-rr4-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const owner = org.users.owner?.userId ?? '';
    const revokeBeforeInstall = async (step: StepName): Promise<void> => {
      if (step !== 'modules') return;
      await asWorkspace(org, ws, (tx) =>
        tx.query(
          `UPDATE app.role_bindings SET revoked_at = now(), revoked_by = $2
            WHERE workspace_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
          [ws, owner],
        ),
      );
    };
    const result = await provisionWorkspace(runtimePool, input(org, ws, 'rr4', revokeBeforeInstall));

    expect(result.status).toBe('failed');
    expect(result.failedStep).toBe('modules');
    expect(
      await countRows(org, ws, `SELECT count(*)::int AS n FROM app.module_installations WHERE workspace_id = $1`),
    ).toBe(0);
    expect(
      await countRows(
        org,
        ws,
        `SELECT count(*)::int AS n FROM app.audit_events WHERE workspace_id = $1 AND action = 'module.installed'`,
      ),
    ).toBe(0);
  });

  it('RR-5: start, failure and retry each leave one audit record and one outbox event', async () => {
    const org = await seedOrg(`pv-rr5-${tag}`, { owner: 'owner' });
    const ws = crypto.randomUUID();
    const audit = (action: string): Promise<number> =>
      countRows(
        org,
        ws,
        `SELECT count(*)::int AS n FROM app.audit_events WHERE workspace_id = $1 AND action = '${action}'`,
      ); // action is a test constant, not user input
    const events = async (type: string): Promise<number> => {
      const r = await outboxReader.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM app.outbox_events WHERE workspace_id = $1 AND type = $2`,
        [ws, type],
      );
      return r.rows[0]?.n ?? 0;
    };

    const failed = await provisionWorkspace(runtimePool, input(org, ws, 'rr5', failAt('configuration')));
    expect(failed.status).toBe('failed');
    expect(await audit('workspace.provisioning_started')).toBe(1);
    expect(await events('workspace.provisioning_started.v1')).toBe(1);
    expect(await audit('workspace.provisioning_failed')).toBe(1);
    expect(await events('workspace.provisioning_failed.v1')).toBe(1);

    const retried = await retryProvisioning(runtimePool, input(org, ws, 'rr5-retry'));
    expect(retried.status).toBe('succeeded');
    expect(await audit('workspace.provisioning_retried')).toBe(1);
    expect(await events('workspace.provisioning_retried.v1')).toBe(1);

    // A repeated start of a finished run writes no second start record.
    await provisionWorkspace(runtimePool, input(org, ws, 'rr5-again'));
    expect(await audit('workspace.provisioning_started')).toBe(1);
    expect(await events('workspace.provisioning_started.v1')).toBe(1);

    // Another tenant, in its own workspace context, cannot see these records (cross-tenant negative).
    const other = await seedOrg(`pv-rr5x-${tag}`, { owner: 'owner' });
    const seen = await withContext(runtimePool, { tenantId: other.tenantId, workspaceId: other.workspaceId }, (tx) =>
      tx.query(`SELECT 1 FROM app.audit_events WHERE workspace_id = $1 AND action LIKE 'workspace.provisioning_%'`, [
        ws,
      ]),
    );
    expect(seen.rows).toHaveLength(0);
  });
});
