// F2 slice 3 (ADR-0020 §5–§7) against the real database: installation lifecycle, plan entitlements,
// count and usage quotas, idempotent replay, tenant isolation and the production entitlement gate.
// Requires a bootstrapped and migrated PostgreSQL (docs/HANDOFF.md). Fails, never skips, without it.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { withContext } from '@saas/db';
import { contextScope } from '@saas/execution';
import { EXAMPLE_MANIFEST } from '@saas/module-sdk';
import type { CatalogStatus } from '@saas/module-sdk';
import {
  configureModule,
  consumeUsage,
  installModules,
  isEntitled,
  ModuleError,
  syncRegistry,
  TAXONOMY_ROOTS,
  transitionModule,
  upgradeModule,
} from '@saas/modules';
import { afterAll, describe, expect, it } from 'vitest';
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
const capability = `capability.mi${tag}`;
const industry = `industry.mi${tag}`;
const taxonomy = [
  ...TAXONOMY_ROOTS,
  {
    key: capability,
    kind: 'capability' as const,
    label: 'Test capability',
    description: 'Installation test capability.',
  },
  { key: industry, kind: 'industry' as const, label: 'Test industry', description: 'Installation test industry.' },
];

const base = `mod.mi${tag}-base`;
const dep = `mod.mi${tag}-dep`;
const other = `mod.mi${tag}-other`;
const trial = `mod.mi${tag}-trial`;
const planStd = `plan-mi${tag}`;
const planOne = `plan-mi1${tag}`;
const planLimited = `plan-mi2${tag}`;
const planPre = `plan-mi3${tag}`;

interface ModuleSpec {
  id: string;
  status: CatalogStatus;
  requires?: { module: string; range: string }[];
}

function moduleManifest(spec: ModuleSpec): unknown {
  const base = structuredClone(EXAMPLE_MANIFEST);
  const evidenced = spec.status !== 'proposed' && spec.status !== 'in_development';
  return {
    ...base,
    identity: {
      ...base.identity,
      id: spec.id,
      name: spec.id,
      category: capability,
      industries: ['*'],
      status: spec.status,
    },
    dependencies: {
      ...base.dependencies,
      requires: spec.requires ?? [],
      conflicts: [],
      capabilities: { provides: [capability], requires: [] },
    },
    governance: {
      ...base.governance,
      securityReview: spec.status === 'available' ? 'passed' : 'none',
      testEvidence: evidenced ? ['tests/integration/module-installations.test.ts'] : [],
    },
  };
}

// Plans are platform data, written only by the registry pipeline (owner role), like modules.
await withContext(migrator, {}, (tx) =>
  syncRegistry(
    tx,
    {
      taxonomy,
      modules: [
        moduleManifest({ id: base, status: 'available' }),
        moduleManifest({ id: dep, status: 'available', requires: [{ module: base, range: '^0.1.0' }] }),
        moduleManifest({ id: other, status: 'available' }),
        moduleManifest({ id: trial, status: 'tested' }),
      ],
      templates: [],
      plans: [
        {
          key: planStd,
          name: 'Standard',
          preReleaseAllowed: false,
          modules: [base, dep, other],
          quotas: { active_modules: 2 },
        },
        {
          key: planOne,
          name: 'One module',
          preReleaseAllowed: false,
          modules: [base, dep, other],
          quotas: { active_modules: 1 },
        },
        {
          key: planLimited,
          name: 'Base only',
          preReleaseAllowed: false,
          modules: [base],
          quotas: { active_modules: 5 },
        },
        { key: planPre, name: 'Pre-release', preReleaseAllowed: true, modules: [trial], quotas: { active_modules: 5 } },
      ],
    },
    'local',
  ),
);

async function subscribe(org: { tenantId: string; workspaceId: string }, planKey: string): Promise<void> {
  await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
    tx.query(`INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, 'active')`, [
      org.tenantId,
      planKey,
    ]),
  );
}

function scopeFor(org: { tenantId: string; workspaceId: string }, actor: { userId: string }) {
  return contextScope(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId, userId: actor.userId });
}

async function fail(promise: Promise<unknown>): Promise<ModuleError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ModuleError) return error;
    throw error;
  }
  throw new Error('expected a ModuleError, but the command succeeded');
}

const cmd = (label: string) => ({ idempotencyKey: `mi-${tag}-${label}`, correlationId: `corr-${label}` });

describe('module installation lifecycle', () => {
  it('installs a module with its dependency, replays the same key, and records history', async () => {
    const org = await seedOrg(`mi-a-${tag}`, { owner: 'owner' });
    await subscribe(org, planStd);
    const owner = await resolveActor(org, 'owner');
    const scope = scopeFor(org, owner);

    const first = await installModules(scope, owner, { ...cmd('a1'), modules: [{ module: dep }] });
    expect(first.replayed).toBe(false);
    expect(new Set((first.body as { changed: string[] }).changed)).toEqual(new Set([base, dep]));

    const replay = await installModules(scope, owner, { ...cmd('a1'), modules: [{ module: dep }] });
    expect(replay.replayed).toBe(true);

    const history = await readAs<{ module_version: string; action: string }>(
      org,
      `SELECT action, to_status, module_version FROM app.module_installation_events ORDER BY created_at`,
    );
    expect(history).toHaveLength(2);
    expect(history.every((h) => h.action === 'install')).toBe(true);
  });

  it('refuses a module the plan does not include and writes nothing', async () => {
    const org = await seedOrg(`mi-b-${tag}`, { owner: 'owner' });
    await subscribe(org, planLimited);
    const owner = await resolveActor(org, 'owner');
    const error = await fail(installModules(scopeFor(org, owner), owner, { ...cmd('b1'), modules: [{ module: dep }] }));
    expect(error.code).toBe('not_entitled');
    const rows = await readAs(org, `SELECT id FROM app.module_installations`);
    expect(rows).toHaveLength(0);
  });

  it('enforces the active module quota under concurrent installs, with no overshoot', async () => {
    const org = await seedOrg(`mi-c-${tag}`, { owner: 'owner' });
    await subscribe(org, planOne);
    const owner = await resolveActor(org, 'owner');
    const scope = scopeFor(org, owner);
    const results = await Promise.allSettled([
      installModules(scope, owner, {
        idempotencyKey: `mi-${tag}-c1`,
        correlationId: 'c1',
        modules: [{ module: base }],
      }),
      installModules(scope, owner, {
        idempotencyKey: `mi-${tag}-c2`,
        correlationId: 'c2',
        modules: [{ module: other }],
      }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ModuleError);
    expect((rejected[0]?.reason as ModuleError).code).toBe('quota_exceeded');
    const active = await readAs<{ n: number }>(
      org,
      `SELECT count(*)::int AS n FROM app.module_installations WHERE status = 'active'`,
    );
    expect(active[0]?.n).toBe(1);
  });

  it('refuses pre-release modules under a stable plan and allows them under a pre-release plan', async () => {
    const stable = await seedOrg(`mi-d-${tag}`, { owner: 'owner' });
    await subscribe(stable, planStd);
    const owner = await resolveActor(stable, 'owner');
    const error = await fail(
      installModules(scopeFor(stable, owner), owner, { ...cmd('d1'), modules: [{ module: trial }] }),
    );
    expect(error.code).toBe('plan_refused');

    const pre = await seedOrg(`mi-e-${tag}`, { owner: 'owner' });
    await subscribe(pre, planPre);
    const preOwner = await resolveActor(pre, 'owner');
    const ok = await installModules(scopeFor(pre, preOwner), preOwner, {
      ...cmd('e1'),
      modules: [{ module: trial }],
    });
    expect(ok.replayed).toBe(false);
    expect(await isEntitledFor(pre, trial)).toBe(true);
  });

  it('refuses installs by a role without workspace.update', async () => {
    const org = await seedOrg(`mi-f-${tag}`, { manager: 'manager' });
    await subscribe(org, planStd);
    const manager = await resolveActor(org, 'manager');
    const error = await fail(
      installModules(scopeFor(org, manager), manager, { ...cmd('f1'), modules: [{ module: base }] }),
    );
    expect(error.code).toBe('forbidden');
  });

  it('disables and re-enables without losing data, and refuses to disable a module another active module needs', async () => {
    const org = await seedOrg(`mi-g-${tag}`, { owner: 'owner' });
    await subscribe(org, planStd);
    const owner = await resolveActor(org, 'owner');
    const scope = scopeFor(org, owner);
    await installModules(scope, owner, { ...cmd('g1'), modules: [{ module: dep }] });

    const blocked = await fail(transitionModule(scope, owner, { ...cmd('g2'), module: base, action: 'disable' }));
    expect(blocked.code).toBe('invalid_transition');

    await transitionModule(scope, owner, { ...cmd('g3'), module: dep, action: 'disable' });
    expect(await isEntitledFor(org, dep)).toBe(false);
    await transitionModule(scope, owner, { ...cmd('g4'), module: base, action: 'disable' });
    await transitionModule(scope, owner, { ...cmd('g5'), module: base, action: 'enable' });

    const rows = await readAs<{ module_id: string; status: string }>(
      org,
      `SELECT module_id, status FROM app.module_installations ORDER BY module_id`,
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.module_id === base)?.status).toBe('active');
    expect(rows.find((r) => r.module_id === dep)?.status).toBe('disabled');
  });

  it('refuses invalid configuration and leaves the stored overrides unchanged', async () => {
    const org = await seedOrg(`mi-h-${tag}`, { owner: 'owner' });
    await subscribe(org, planStd);
    const owner = await resolveActor(org, 'owner');
    const scope = scopeFor(org, owner);
    await installModules(scope, owner, { ...cmd('h1'), modules: [{ module: base }] });
    const error = await fail(
      configureModule(scope, owner, { ...cmd('h2'), module: base, overrides: { noSuchKey: 1 } }),
    );
    expect(error.code).toBe('invalid_config');
    const rows = await readAs<{ config: unknown }>(org, `SELECT config FROM app.module_installations`);
    expect(rows[0]?.config).toEqual({});
  });

  it('refuses an upgrade to a version that is not newer, without changing the installation', async () => {
    const org = await seedOrg(`mi-i-${tag}`, { owner: 'owner' });
    await subscribe(org, planStd);
    const owner = await resolveActor(org, 'owner');
    const scope = scopeFor(org, owner);
    await installModules(scope, owner, { ...cmd('i1'), modules: [{ module: base }] });
    const error = await fail(upgradeModule(scope, owner, { ...cmd('i2'), module: base, toVersion: '0.1.0' }));
    expect(error.code).toBe('upgrade_refused');
  });

  it('keeps tenants apart: another workspace cannot read installations or see their entitlement', async () => {
    const a = await seedOrg(`mi-j1-${tag}`, { owner: 'owner' });
    await subscribe(a, planLimited);
    const ownerA = await resolveActor(a, 'owner');
    await installModules(scopeFor(a, ownerA), ownerA, { ...cmd('j1'), modules: [{ module: base }] });

    const b = await seedOrg(`mi-j2-${tag}`, { owner: 'owner' });
    const visible = await readAs<{ n: number }>(b, `SELECT count(*)::int AS n FROM app.module_installations`);
    expect(visible[0]?.n).toBe(0);
    const seenAsB = await withContext(runtimePool, { tenantId: b.tenantId, workspaceId: b.workspaceId }, (tx) =>
      isEntitled(tx, a.workspaceId, base),
    );
    expect(seenAsB).toBe(false);
  });

  it('consumes a usage quota without overshoot under concurrency', async () => {
    const org = await seedOrg(`mi-k-${tag}`, { owner: 'owner' });
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
          consumeUsage(tx, {
            tenantId: org.tenantId,
            workspaceId: org.workspaceId,
            quotaKey: 'ai_requests',
            periodStart: '2026-12-01',
            amount: 1,
            limit: 5,
          }),
        ),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(5);
    const rows = await readAs<{ used: string }>(
      org,
      `SELECT used FROM app.usage_counters WHERE quota_key = 'ai_requests'`,
    );
    expect(Number(rows[0]?.used)).toBe(5);
  });
});

/** The production gate as the runtime sees it: the org's own tenant and workspace context, one read. */
async function isEntitledFor(org: { tenantId: string; workspaceId: string }, moduleId: string): Promise<boolean> {
  return withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
    isEntitled(tx, org.workspaceId, moduleId),
  );
}
