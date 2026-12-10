// The real first-party catalog (packages/module-catalog) through the real F2 engine and the production
// entitlement gate: register, install under a pre-release plan, use, disable keeping data, enable,
// retire and reinstall keeping data, refuse under a stable plan, and keep tenants apart. This is the
// lifecycle evidence a module needs before its catalog status may be `tested`
// (docs/product/module-catalog.md). The domain workflows themselves are covered by the other F3
// tests, which use the fixture gate.
// SYNTHETIC TEST DATA ONLY. Requires a bootstrapped and migrated PostgreSQL (docs/HANDOFF.md).
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import type { WorkspaceActor } from '@saas/authorization';
import { withContext } from '@saas/db';
import { contextScope } from '@saas/execution';
import { listResources } from '@saas/mod-booking';
import { createCatalogItem, listCatalog } from '@saas/mod-catalog';
import { createCustomer, listCustomers } from '@saas/mod-customer-profiles';
import { createStockItem, listStock } from '@saas/mod-inventory';
import { listOrders } from '@saas/mod-orders';
import { createEmployee, listEmployees } from '@saas/mod-staff';
import { createTask, listTasks } from '@saas/mod-tasks';
import { listInbox } from '@saas/mod-webchat';
import { CATALOG } from '@saas/module-catalog';
import type { ModuleDeps } from '@saas/module-kernel';
import { configureOperations, DomainError } from '@saas/module-kernel';
import { installModules, ModuleError, productionEntitlementGate, syncRegistry, transitionModule } from '@saas/modules';
import { ProvisioningError, provisionWorkspace } from '@saas/provisioning';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import { ALL_MODULES, DEFAULT_SETTINGS, meta, readAs, resolveActor, runtimePool, seedOrg } from './fixtures.js';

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
const tag = randomBytes(4).toString('hex');
const pilotPlan = `plan-f3pilot${tag}`;
const stablePlan = `plan-f3stable${tag}`;
const deps: ModuleDeps = { pool: runtimePool, entitlements: productionEntitlementGate };

/** One gate-checked read per module: it succeeds only while the module is enabled for the workspace. */
const probes: Record<string, (actor: WorkspaceActor) => Promise<unknown[]>> = {
  'mod.customer-profiles': (a) => listCustomers(deps, a),
  'mod.digital-catalogue': (a) => listCatalog(deps, a, { includeInactive: true }),
  'mod.stock-management': (a) => listStock(deps, a),
  'mod.orders': (a) => listOrders(deps, a),
  'mod.reservations': (a) => listResources(deps, a),
  'mod.employees': (a) => listEmployees(deps, a, true),
  'mod.task-management': (a) => listTasks(deps, a),
  'mod.web-chat': (a) => listInbox(deps, a),
};

async function refusedCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError || error instanceof ModuleError) return error.code;
    throw error;
  }
  throw new Error('expected a refusal, but the call succeeded');
}

async function subscribe(org: Org, planKey: string, status: 'active' | 'suspended' = 'active'): Promise<void> {
  await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
    tx.query(`INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, $3)`, [
      org.tenantId,
      planKey,
      status,
    ]),
  );
}

const scopeFor = (org: Org, actor: { userId: string }) =>
  contextScope(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId, userId: actor.userId });
const command = (label: string) => ({ idempotencyKey: `f3l-${tag}-${label}`, correlationId: `corr-f3l-${label}` });

let org: Org;
let owner: WorkspaceActor;

beforeAll(async () => {
  // The catalog exactly as `pnpm run registry:sync` registers it, plus two test plans.
  await withContext(migrator, {}, (tx) =>
    syncRegistry(
      tx,
      {
        ...CATALOG,
        plans: [
          {
            key: pilotPlan,
            name: 'Pilot (test)',
            preReleaseAllowed: true,
            modules: ALL_MODULES,
            quotas: { active_modules: 20 },
          },
          {
            key: stablePlan,
            name: 'Stable (test)',
            preReleaseAllowed: false,
            modules: ALL_MODULES,
            quotas: { active_modules: 20 },
          },
        ],
      },
      'local',
    ),
  );
  org = await seedOrg(`f3l-a-${tag}`, { owner: 'owner' });
  await subscribe(org, pilotPlan);
  owner = await resolveActor(org, 'owner');
  // Workspace settings belong to the kernel, not to a catalog module (time zone, currency).
  await configureOperations(deps, owner, DEFAULT_SETTINGS, meta('settings'));
});

afterAll(async () => {
  await migrator.end();
});

describe('the real F3 catalog under the production entitlement gate', () => {
  it('serves nothing before installation, then every module after one idempotent install', async () => {
    for (const [module, probe] of Object.entries(probes)) {
      expect(await refusedCode(probe(owner)), module).toBe('module_not_enabled');
    }
    const first = await installModules(scopeFor(org, owner), owner, {
      ...command('install'),
      modules: ALL_MODULES.map((module) => ({ module })),
    });
    expect(new Set((first.body as { changed: string[] }).changed)).toEqual(new Set(ALL_MODULES));
    const replay = await installModules(scopeFor(org, owner), owner, {
      ...command('install'),
      modules: ALL_MODULES.map((module) => ({ module })),
    });
    expect(replay.replayed).toBe(true);
    for (const [module, probe] of Object.entries(probes)) {
      await expect(probe(owner), module).resolves.toBeInstanceOf(Array);
    }
  });

  it('keeps business data while a module is disabled, refuses it meanwhile, and serves it again', async () => {
    const customer = (await createCustomer(deps, owner, { displayName: 'Lifecycle customer' }, meta('c'))).body;
    const employee = (await createEmployee(deps, owner, { displayName: 'Lifecycle employee' }, meta('e'))).body;
    const task = (
      await createTask(deps, owner, { title: 'Lifecycle task', assigneeEmployeeId: employee.id }, meta('t'))
    ).body;
    const stock = (await createStockItem(deps, owner, { sku: 'LC-1', name: 'Lifecycle', unit: 'pcs' }, meta('s'))).body;
    const item = (
      await createCatalogItem(
        deps,
        owner,
        {
          sku: 'LC-SVC',
          kind: 'service',
          name: 'Lifecycle service',
          priceMinor: 1000,
          currency: 'EUR',
          durationMinutes: 45,
        },
        meta('i'),
      )
    ).body;

    // A module another active module needs cannot be disabled.
    expect(
      await refusedCode(
        transitionModule(scopeFor(org, owner), owner, {
          ...command('disable-customers'),
          module: 'mod.customer-profiles',
          action: 'disable',
        }),
      ),
    ).toBe('invalid_transition');

    await transitionModule(scopeFor(org, owner), owner, {
      ...command('disable-tasks'),
      module: 'mod.task-management',
      action: 'disable',
    });
    expect(await refusedCode(listTasks(deps, owner))).toBe('module_not_enabled');
    expect(await refusedCode(createTask(deps, owner, { title: 'While off' }, meta('t2')))).toBe('module_not_enabled');
    // Disable stops execution and keeps the data (ADR-0011).
    const kept = await readAs<{ id: string }>(org, `SELECT id FROM app.tasks WHERE id = $1`, [task.id]);
    expect(kept).toHaveLength(1);
    // Other modules keep working.
    expect((await listCustomers(deps, owner)).map((c) => c.id)).toContain(customer.id);
    expect((await listStock(deps, owner)).map((s) => s.id)).toContain(stock.id);
    expect((await listCatalog(deps, owner, { includeInactive: true })).map((c) => c.id)).toContain(item.id);

    await transitionModule(scopeFor(org, owner), owner, {
      ...command('enable-tasks'),
      module: 'mod.task-management',
      action: 'enable',
    });
    expect((await listTasks(deps, owner)).map((t) => t.id)).toContain(task.id);
  });

  it('retires a module and reinstalls it with its data kept', async () => {
    const before = (await listInbox(deps, owner)).length;
    await transitionModule(scopeFor(org, owner), owner, {
      ...command('retire-chat'),
      module: 'mod.web-chat',
      action: 'retire',
    });
    expect(await refusedCode(listInbox(deps, owner))).toBe('module_not_enabled');
    const retired = await readAs<{ status: string }>(
      org,
      `SELECT status FROM app.module_installations WHERE module_id = 'mod.web-chat'`,
    );
    expect(retired).toEqual([{ status: 'retired' }]);

    await installModules(scopeFor(org, owner), owner, {
      ...command('reinstall-chat'),
      modules: [{ module: 'mod.web-chat' }],
    });
    expect(await listInbox(deps, owner)).toHaveLength(before);
    const tasks = await listTasks(deps, owner);
    expect(tasks.length).toBeGreaterThan(0);
  });

  it('refuses the same modules to a tenant on a stable plan: tested is pre-release only', async () => {
    const stable = await seedOrg(`f3l-b-${tag}`, { owner: 'owner' });
    await subscribe(stable, stablePlan);
    const stableOwner = await resolveActor(stable, 'owner');
    const code = await refusedCode(
      installModules(scopeFor(stable, stableOwner), stableOwner, {
        ...command('stable-install'),
        modules: [{ module: 'mod.customer-profiles' }],
      }),
    );
    expect(code).toBe('plan_refused');
    expect(await readAs(stable, `SELECT id FROM app.module_installations`)).toHaveLength(0);
    expect(await refusedCode(listCustomers(deps, stableOwner))).toBe('module_not_enabled');
  });

  it('keeps tenants apart: another pilot tenant sees none of the first tenant’s data', async () => {
    const other = await seedOrg(`f3l-c-${tag}`, { owner: 'owner' });
    await subscribe(other, pilotPlan);
    const otherOwner = await resolveActor(other, 'owner');
    expect(await refusedCode(listCustomers(deps, otherOwner))).toBe('module_not_enabled');
    await installModules(scopeFor(other, otherOwner), otherOwner, {
      ...command('other-install'),
      modules: ALL_MODULES.map((module) => ({ module })),
    });
    for (const [module, probe] of Object.entries(probes)) {
      expect(await probe(otherOwner), module).toEqual([]);
    }
  });

  it('a pilot tenant provisions a workspace from each demo template, end to end, with its real modules active', async () => {
    const pilot = await seedOrg(`f3l-d-${tag}`, { owner: 'owner' });
    await subscribe(pilot, pilotPlan);
    for (const template of CATALOG.templates as { id: string; version: string; modules: { module: string }[] }[]) {
      const workspaceId = randomUUID();
      const result = await provisionWorkspace(runtimePool, {
        tenantId: pilot.tenantId,
        workspaceId,
        ownerUserId: pilot.users.owner?.userId ?? '',
        slug: template.id.replace('tpl.', ''),
        name: `Demo ${template.id}`,
        planKey: pilotPlan,
        templateId: template.id,
        templateVersion: template.version,
        correlationId: `corr-f3l-demo-${template.id}`,
      });
      expect(result.status, template.id).toBe('succeeded');
      const installed = await withContext(runtimePool, { tenantId: pilot.tenantId, workspaceId }, async (tx) => {
        const { rows } = await tx.query<{ module_id: string; status: string }>(
          `SELECT module_id, status FROM app.module_installations ORDER BY module_id`,
        );
        return rows;
      });
      expect(installed.map((r) => r.module_id).sort(), template.id).toEqual(
        template.modules.map((m) => m.module).sort(),
      );
      expect(
        installed.every((r) => r.status === 'active'),
        template.id,
      ).toBe(true);
    }
  });

  it('refuses a tested template without an active pre-release subscription and writes nothing', async () => {
    // The refusals below must come from the rule, not from a template that was never registered.
    const registered = await withContext(migrator, {}, (tx) =>
      tx.query<{ status: string }>(
        `SELECT status FROM app.template_versions WHERE template_id = 'tpl.small-retail' AND version = '0.1.0'`,
      ),
    );
    expect(registered.rows.map((r) => r.status)).toEqual(['tested']);

    const cases: { label: string; subscription?: [string, 'active' | 'suspended']; planKey: string; code: string }[] = [
      // First provisioning: no subscription yet, a self-selectable stable plan.
      { label: 'none', planKey: stablePlan, code: 'template_not_available' },
      // A tenant cannot pick a pre-release plan for itself either.
      { label: 'self-pilot', planKey: pilotPlan, code: 'plan_not_selectable' },
      { label: 'stable', subscription: [stablePlan, 'active'], planKey: stablePlan, code: 'template_not_available' },
      { label: 'suspended', subscription: [pilotPlan, 'suspended'], planKey: pilotPlan, code: 'subscription_inactive' },
      { label: 'mismatch', subscription: [pilotPlan, 'active'], planKey: stablePlan, code: 'plan_mismatch' },
    ];
    for (const c of cases) {
      const tenant = await seedOrg(`f3l-e-${c.label}-${tag}`, { owner: 'owner' });
      if (c.subscription) await subscribe(tenant, ...c.subscription);
      const workspaceId = randomUUID();
      const refused = await provisionWorkspace(runtimePool, {
        tenantId: tenant.tenantId,
        workspaceId,
        ownerUserId: tenant.users.owner?.userId ?? '',
        slug: 'shop',
        name: 'Shop',
        planKey: c.planKey,
        templateId: 'tpl.small-retail',
        templateVersion: '0.1.0',
        correlationId: `corr-f3l-refused-${c.label}`,
      }).catch((error: unknown) => error);
      expect(refused, c.label).toBeInstanceOf(ProvisioningError);
      expect((refused as ProvisioningError).code, c.label).toBe(c.code);

      // Nothing was written: no workspace, no run, and the subscription is unchanged.
      const written = await withContext(runtimePool, { tenantId: tenant.tenantId, workspaceId }, async (tx) => ({
        workspaces: (await tx.query(`SELECT 1 FROM app.workspaces WHERE id = $1`, [workspaceId])).rowCount,
        runs: (await tx.query(`SELECT 1 FROM app.provisioning_runs WHERE workspace_id = $1`, [workspaceId])).rowCount,
        subscriptions: (
          await tx.query<{ plan_key: string; status: string }>(
            `SELECT plan_key, status FROM app.tenant_subscriptions WHERE tenant_id = $1`,
            [tenant.tenantId],
          )
        ).rows.map((r) => [r.plan_key, r.status]),
      }));
      expect(written, c.label).toEqual({
        workspaces: 0,
        runs: 0,
        subscriptions: c.subscription ? [c.subscription] : [],
      });
    }
  });
});
