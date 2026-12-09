import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import { authorize } from '@saas/authorization';
import type { Tx } from '@saas/db';
import { enqueue } from '@saas/events';
import type { CommandResponse, TransactionScope } from '@saas/execution';
import { executeIdempotent } from '@saas/execution';
import type { CatalogStatus, ModuleManifest } from '@saas/module-sdk';
import {
  compareVersions,
  effectiveConfig,
  isVersion,
  majorOf,
  parseOverrides,
  satisfies,
  upgradeOverrides,
} from '@saas/module-sdk';
import { loadRegistry } from './registry.js';
import { resolveModules } from './resolver.js';

/**
 * Installation lifecycle, entitlements and quotas (ADR-0020 §5–§7). Every command runs as one
 * idempotent transaction: the state change, its history row, the audit event and the outbox event
 * commit together, and the action receipt stores the response for replays. A refused command rolls
 * everything back and stores no receipt, so a corrected retry is evaluated again.
 *
 * Concurrency: the tenant subscription row is locked (`FOR UPDATE`) before any entitlement or quota
 * decision, so two commands for one tenant run one after the other. Count quotas therefore cannot
 * overshoot, even under concurrent requests.
 *
 * Phase note: a module install has no external step yet (no install hook), so an install goes
 * straight to `active` in the same transaction. A future hook would add `installing` in between.
 */

export type InstallationStatus = 'installing' | 'active' | 'disabled' | 'failed' | 'retired';
type Action = 'install' | 'enable' | 'disable' | 'retire' | 'configure' | 'upgrade';

export type ModuleErrorCode =
  | 'forbidden'
  | 'subscription_missing'
  | 'subscription_inactive'
  | 'not_entitled'
  | 'quota_exceeded'
  | 'plan_refused'
  | 'not_installed'
  | 'invalid_transition'
  | 'invalid_config'
  | 'upgrade_refused'
  | 'workspace_not_active'
  | 'tenant_not_active';

/** A refused command. The API maps `code` to a status and a structured error body. */
export class ModuleError extends Error {
  constructor(
    readonly code: ModuleErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ModuleError';
  }
}

export interface WorkspaceCommand {
  idempotencyKey: string;
  correlationId: string;
}

export interface ModuleRequest {
  module: string;
  range?: string | undefined;
}

interface InstallRow {
  id: string;
  module_id: string;
  module_version: string;
  status: InstallationStatus;
  config: Record<string, unknown>;
}

interface PlanState {
  preReleaseAllowed: boolean;
  modules: Set<string>;
  quotas: Map<string, number>;
}

const PAST: Record<Action, string> = {
  install: 'installed',
  enable: 'enabled',
  disable: 'disabled',
  retire: 'retired',
  configure: 'configured',
  upgrade: 'upgraded',
};

function requireAdmin(actor: WorkspaceActor): void {
  const decision = authorize(actor, 'workspace.update');
  if (!decision.allowed) throw new ModuleError('forbidden', decision.reason);
}

/** Lock the tenant subscription and read its plan. Every entitlement and quota decision runs after this. */
async function lockPlan(tx: Tx, tenantId: string, workspaceId: string): Promise<PlanState> {
  // Module commands run only for an active or provisioning workspace of an active tenant; a failed
  // workspace or a suspended tenant refuses them (review finding R2), also on the provisioning path.
  const ws = await tx.query<{ status: string; tenant_status: string }>(
    `SELECT w.status, t.status AS tenant_status
       FROM app.workspaces w JOIN app.tenants t ON t.id = w.tenant_id
      WHERE w.tenant_id = $1 AND w.id = $2`,
    [tenantId, workspaceId],
  );
  const wsStatus = ws.rows[0]?.status;
  if (wsStatus !== 'active' && wsStatus !== 'provisioning') {
    throw new ModuleError('workspace_not_active', `the workspace is ${wsStatus ?? 'missing'}`);
  }
  if (ws.rows[0]?.tenant_status !== 'active') throw new ModuleError('tenant_not_active', 'the tenant is not active');
  const sub = await tx.query<{ plan_key: string; status: string }>(
    'SELECT plan_key, status FROM app.tenant_subscriptions WHERE tenant_id = $1 FOR UPDATE',
    [tenantId],
  );
  const row = sub.rows[0];
  if (!row) throw new ModuleError('subscription_missing', 'the tenant has no subscription');
  if (row.status !== 'active') throw new ModuleError('subscription_inactive', 'the subscription is not active');
  const plan = await tx.query<{ pre_release_allowed: boolean }>(
    'SELECT pre_release_allowed FROM app.plans WHERE key = $1',
    [row.plan_key],
  );
  const modules = await tx.query<{ module_id: string }>('SELECT module_id FROM app.plan_modules WHERE plan_key = $1', [
    row.plan_key,
  ]);
  const quotas = await tx.query<{ quota_key: string; limit_value: string }>(
    'SELECT quota_key, limit_value FROM app.plan_quotas WHERE plan_key = $1',
    [row.plan_key],
  );
  return {
    preReleaseAllowed: plan.rows[0]?.pre_release_allowed ?? false,
    modules: new Set(modules.rows.map((m) => m.module_id)),
    quotas: new Map(quotas.rows.map((q) => [q.quota_key, Number(q.limit_value)])),
  };
}

/** A version may be newly activated when it is available, or tested under a pre-release plan. */
function activatable(status: CatalogStatus, plan: PlanState): boolean {
  return status === 'available' || (status === 'tested' && plan.preReleaseAllowed);
}

function activatableStatuses(plan: PlanState): CatalogStatus[] {
  return plan.preReleaseAllowed ? ['available', 'tested'] : ['available'];
}

function versionOf(modules: readonly ModuleManifest[], id: string, version: string): ModuleManifest | undefined {
  return modules.find((m) => m.identity.id === id && m.identity.version === version);
}

async function findInstall(tx: Tx, moduleId: string, lock: boolean): Promise<InstallRow | undefined> {
  const r = await tx.query<InstallRow>(
    `SELECT id, module_id, module_version, status, config FROM app.module_installations
      WHERE module_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [moduleId],
  );
  return r.rows[0];
}

async function activeCount(tx: Tx): Promise<number> {
  const r = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.module_installations WHERE status = 'active'`,
  );
  return r.rows[0]?.n ?? 0;
}

function assertQuota(plan: PlanState, active: number, adding: number): void {
  const limit = plan.quotas.get('active_modules') ?? 0;
  if (active + adding > limit) {
    throw new ModuleError(
      'quota_exceeded',
      `active modules would be ${String(active + adding)}, the plan allows ${String(limit)}`,
      {
        quota: 'active_modules',
        limit,
      },
    );
  }
}

/** Audit, outbox and the history row for one state change, in the caller's transaction. */
async function logChange(
  tx: Tx,
  actor: Extract<WorkspaceActor, { kind: 'member' }>,
  correlationId: string,
  change: {
    installationId: string;
    module: string;
    action: Action;
    from: InstallationStatus | null;
    to: InstallationStatus;
    version: string;
    detail?: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.module_installation_events
       (tenant_id, workspace_id, id, installation_id, action, from_status, to_status, module_version, actor_user_id, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      actor.tenantId,
      actor.workspaceId,
      randomUUID(),
      change.installationId,
      change.action,
      change.from,
      change.to,
      change.version,
      actor.userId,
      correlationId,
    ],
  );
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType: 'user',
    actorId: actor.userId,
    action: `module.${PAST[change.action]}`,
    outcome: 'success',
    targetType: 'module_installation',
    targetId: change.installationId,
    correlationId,
    metadata: {
      module: change.module,
      version: change.version,
      to: change.to,
      ...(change.detail === undefined ? {} : { detail: change.detail }),
    },
  });
  await enqueue(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    type: `module.${PAST[change.action]}.v1`,
    actorType: 'user',
    actorId: actor.userId,
    correlationId,
    aggregateType: 'module_installation',
    aggregateId: change.installationId,
    payload: { module: change.module, version: change.version, to: change.to },
  });
}

function member(actor: WorkspaceActor): Extract<WorkspaceActor, { kind: 'member' }> {
  if (actor.kind !== 'member') throw new ModuleError('forbidden', 'support access is read-only');
  return actor;
}

/** Install or re-activate modules and their dependencies (resolver plan), within entitlements and quotas. */
export async function installModules(
  scope: TransactionScope,
  actor: WorkspaceActor,
  cmd: WorkspaceCommand & { modules: readonly ModuleRequest[] },
): Promise<CommandResponse & { replayed: boolean }> {
  requireAdmin(actor);
  const m = member(actor);
  return executeIdempotent(
    scope,
    { idempotencyKey: cmd.idempotencyKey, operation: 'modules.install', request: cmd.modules },
    async (tx) => {
      const plan = await lockPlan(tx, m.tenantId, m.workspaceId);
      const snapshot = await loadRegistry(tx);
      const rows = await tx.query<InstallRow>(
        'SELECT id, module_id, module_version, status, config FROM app.module_installations',
      );
      const byModule = new Map(rows.rows.map((r) => [r.module_id, r]));
      const pinned = rows.rows
        .filter((r) => r.status !== 'retired')
        .map((r) => ({ module: r.module_id, version: r.module_version }));
      const result = resolveModules({
        catalog: snapshot.modules.map((manifest) => ({ manifest })),
        requested: cmd.modules,
        installed: pinned,
        activatable: activatableStatuses(plan),
      });
      if (!result.ok) {
        throw new ModuleError(
          'plan_refused',
          `the request cannot be resolved (${result.errors.map((e) => e.code).join(', ')})`,
          result.errors,
        );
      }
      // Only entries that are not active yet change state: new installs, re-activations and dependencies.
      const changes = result.plan.filter((p) => byModule.get(p.module)?.status !== 'active');
      const notEntitled = changes.filter((p) => !plan.modules.has(p.module)).map((p) => p.module);
      if (notEntitled.length > 0) {
        throw new ModuleError('not_entitled', `the plan does not include ${notEntitled.join(', ')}`, notEntitled);
      }
      // A disabled or failed installation keeps its pinned version, which the resolver accepts even
      // when its catalog status moved on. Re-activating it follows the enable rule: only an
      // activatable version runs again (a deprecated or retired version takes an upgrade first).
      const stale = changes
        .filter((p) => {
          const existing = byModule.get(p.module);
          if (!existing || existing.status === 'retired') return false;
          const manifest = versionOf(snapshot.modules, p.module, p.version);
          return !manifest || !activatable(manifest.identity.status, plan);
        })
        .map((p) => `${p.module}@${p.version}`);
      if (stale.length > 0) {
        throw new ModuleError('not_entitled', `these versions cannot be activated again: ${stale.join(', ')}`, stale);
      }
      assertQuota(plan, await activeCount(tx), changes.length);

      for (const p of changes) {
        const manifest = versionOf(snapshot.modules, p.module, p.version);
        if (!manifest) throw new ModuleError('plan_refused', `${p.module}@${p.version} is not registered`);
        const existing = byModule.get(p.module);
        if (existing) {
          // A retired installation is not pinned, so the resolver may pick another version. Its kept
          // data and overrides belong to the old version: the same rules as an upgrade apply.
          let config = existing.config;
          if (existing.module_version !== p.version) {
            if (compareVersions(p.version, existing.module_version) < 0) {
              throw new ModuleError(
                'plan_refused',
                `${p.module} was installed at ${existing.module_version}; reinstalling ${p.version} would downgrade it`,
              );
            }
            if (majorOf(p.version) !== majorOf(existing.module_version)) {
              throw new ModuleError(
                'plan_refused',
                `${p.module} was installed at ${existing.module_version}; a major version change needs a reviewed migration plan`,
              );
            }
            const carried = upgradeOverrides(manifest.configuration.fields, existing.config);
            if (carried.conflicts.length > 0) {
              throw new ModuleError('plan_refused', 'the new version rejects current overrides', carried.conflicts);
            }
            config = carried.kept;
          }
          await tx.query(
            `UPDATE app.module_installations
              SET module_version = $2, status = 'active', grants = $3, config = $4, version = version + 1, updated_at = now()
            WHERE id = $1`,
            [existing.id, p.version, JSON.stringify(manifest.policy.defaultGrants), JSON.stringify(config)],
          );
          await logChange(tx, m, cmd.correlationId, {
            installationId: existing.id,
            module: p.module,
            action: 'install',
            from: existing.status,
            to: 'active',
            version: p.version,
          });
        } else {
          const id = randomUUID();
          await tx.query(
            `INSERT INTO app.module_installations (tenant_id, workspace_id, id, module_id, module_version, status, config, grants)
           VALUES ($1, $2, $3, $4, $5, 'active', '{}', $6)`,
            [m.tenantId, m.workspaceId, id, p.module, p.version, JSON.stringify(manifest.policy.defaultGrants)],
          );
          await logChange(tx, m, cmd.correlationId, {
            installationId: id,
            module: p.module,
            action: 'install',
            from: null,
            to: 'active',
            version: p.version,
          });
        }
      }
      return {
        status: 200,
        body: {
          modules: result.plan.map((p) => ({
            module: p.module,
            version: p.version,
            action: p.action,
            requestedBy: p.requestedBy,
          })),
          changed: changes.map((p) => p.module),
        },
      };
    },
  );
}

const TRANSITIONS: Record<'disable' | 'enable' | 'retire', { from: InstallationStatus[]; to: InstallationStatus }> = {
  disable: { from: ['active'], to: 'disabled' },
  enable: { from: ['disabled', 'failed'], to: 'active' },
  retire: { from: ['active', 'disabled', 'failed', 'installing'], to: 'retired' },
};

/** Disable keeps the data and stops execution; retire keeps the data too; enable re-checks entitlements and quotas. */
export async function transitionModule(
  scope: TransactionScope,
  actor: WorkspaceActor,
  cmd: WorkspaceCommand & { module: string; action: 'disable' | 'enable' | 'retire' },
): Promise<CommandResponse & { replayed: boolean }> {
  requireAdmin(actor);
  const m = member(actor);
  return executeIdempotent(
    scope,
    { idempotencyKey: cmd.idempotencyKey, operation: `modules.${cmd.action}`, request: { module: cmd.module } },
    async (tx) => {
      const plan = await lockPlan(tx, m.tenantId, m.workspaceId);
      const row = await findInstall(tx, cmd.module, true);
      if (!row) throw new ModuleError('not_installed', `${cmd.module} is not installed in this workspace`);
      const rule = TRANSITIONS[cmd.action];
      if (!rule.from.includes(row.status)) {
        throw new ModuleError('invalid_transition', `${cmd.action} is not allowed from ${row.status}`);
      }
      if (cmd.action === 'enable') {
        const snapshot = await loadRegistry(tx);
        const manifest = versionOf(snapshot.modules, row.module_id, row.module_version);
        if (!manifest || !activatable(manifest.identity.status, plan) || !plan.modules.has(row.module_id)) {
          throw new ModuleError(
            'not_entitled',
            `${row.module_id}@${row.module_version} cannot be enabled under this plan`,
          );
        }
        // The mirror of the disable rule: a module never runs while a module it requires is not active
        // at a version its range accepts. Install re-activates dependencies; enable does not.
        const active = await tx.query<{ module_id: string; module_version: string }>(
          "SELECT module_id, module_version FROM app.module_installations WHERE status = 'active'",
        );
        const activeVersions = new Map(active.rows.map((a) => [a.module_id, a.module_version]));
        const unmet = manifest.dependencies.requires
          .filter((d) => {
            const v = activeVersions.get(d.module);
            return v === undefined || !satisfies(v, d.range);
          })
          .map((d) => d.module);
        if (unmet.length > 0) {
          throw new ModuleError(
            'invalid_transition',
            `${row.module_id} requires ${unmet.join(', ')} to be active; install or enable it first`,
            unmet,
          );
        }
        assertQuota(plan, await activeCount(tx), 1);
      }
      if (rule.to !== 'active') {
        // A module another active module requires cannot leave the active state (no silent breakage).
        const snapshot = await loadRegistry(tx);
        const active = await tx.query<InstallRow>(
          "SELECT id, module_id, module_version, status, config FROM app.module_installations WHERE status = 'active' AND module_id <> $1",
          [row.module_id],
        );
        const dependents = active.rows.filter((a) => {
          const manifest = versionOf(snapshot.modules, a.module_id, a.module_version);
          return manifest?.dependencies.requires.some((r) => r.module === row.module_id) ?? false;
        });
        if (dependents.length > 0) {
          throw new ModuleError(
            'invalid_transition',
            `${row.module_id} is required by ${dependents.map((d) => d.module_id).join(', ')}`,
          );
        }
      }
      await tx.query(
        `UPDATE app.module_installations SET status = $2, version = version + 1, updated_at = now() WHERE id = $1`,
        [row.id, rule.to],
      );
      await logChange(tx, m, cmd.correlationId, {
        installationId: row.id,
        module: row.module_id,
        action: cmd.action,
        from: row.status,
        to: rule.to,
        version: row.module_version,
      });
      return { status: 200, body: { module: row.module_id, status: rule.to } };
    },
  );
}

/** Replace the tenant's configuration overrides (validated against the installed version's fields). */
export async function configureModule(
  scope: TransactionScope,
  actor: WorkspaceActor,
  cmd: WorkspaceCommand & { module: string; overrides: unknown },
): Promise<CommandResponse & { replayed: boolean }> {
  requireAdmin(actor);
  const m = member(actor);
  return executeIdempotent(
    scope,
    {
      idempotencyKey: cmd.idempotencyKey,
      operation: 'modules.configure',
      request: { module: cmd.module, overrides: cmd.overrides },
    },
    async (tx) => {
      await lockPlan(tx, m.tenantId, m.workspaceId);
      const row = await findInstall(tx, cmd.module, true);
      if (!row || row.status === 'retired') throw new ModuleError('not_installed', `${cmd.module} is not installed`);
      const snapshot = await loadRegistry(tx);
      const manifest = versionOf(snapshot.modules, row.module_id, row.module_version);
      if (!manifest) throw new ModuleError('not_installed', `${cmd.module}@${row.module_version} is not registered`);
      const parsed = parseOverrides(manifest.configuration.fields, cmd.overrides);
      if (!parsed.ok) throw new ModuleError('invalid_config', parsed.issues.join('; '), parsed.issues);
      await tx.query(
        `UPDATE app.module_installations SET config = $2, version = version + 1, updated_at = now() WHERE id = $1`,
        [row.id, JSON.stringify(parsed.value)],
      );
      await logChange(tx, m, cmd.correlationId, {
        installationId: row.id,
        module: row.module_id,
        action: 'configure',
        from: row.status,
        to: row.status,
        version: row.module_version,
      });
      return {
        status: 200,
        body: { module: row.module_id, config: effectiveConfig(manifest.configuration.fields, parsed.value) },
      };
    },
  );
}

/**
 * Move an installation to a newer version of the same major. Overrides carry over; an override the
 * new version rejects refuses the upgrade. Dependencies must already be installed: an upgrade never
 * installs anything implicitly.
 */
export async function upgradeModule(
  scope: TransactionScope,
  actor: WorkspaceActor,
  cmd: WorkspaceCommand & { module: string; toVersion: string },
): Promise<CommandResponse & { replayed: boolean }> {
  requireAdmin(actor);
  const m = member(actor);
  return executeIdempotent(
    scope,
    {
      idempotencyKey: cmd.idempotencyKey,
      operation: 'modules.upgrade',
      request: { module: cmd.module, toVersion: cmd.toVersion },
    },
    async (tx) => {
      const plan = await lockPlan(tx, m.tenantId, m.workspaceId);
      const row = await findInstall(tx, cmd.module, true);
      if (!row || row.status === 'retired') throw new ModuleError('not_installed', `${cmd.module} is not installed`);
      if (!isVersion(cmd.toVersion)) throw new ModuleError('upgrade_refused', `${cmd.toVersion} is not a version`);
      if (compareVersions(cmd.toVersion, row.module_version) <= 0) {
        throw new ModuleError('upgrade_refused', `${cmd.toVersion} is not newer than ${row.module_version}`);
      }
      if (majorOf(cmd.toVersion) !== majorOf(row.module_version)) {
        throw new ModuleError('upgrade_refused', 'a major version change needs a reviewed migration plan');
      }
      if (!plan.modules.has(cmd.module))
        throw new ModuleError('not_entitled', `the plan does not include ${cmd.module}`);
      const snapshot = await loadRegistry(tx);
      const next = versionOf(snapshot.modules, cmd.module, cmd.toVersion);
      if (!next || !activatable(next.identity.status, plan)) {
        throw new ModuleError('not_entitled', `${cmd.module}@${cmd.toVersion} is not activatable under this plan`);
      }
      const carried = upgradeOverrides(next.configuration.fields, row.config);
      if (carried.conflicts.length > 0) {
        throw new ModuleError('upgrade_refused', 'the new version rejects current overrides', carried.conflicts);
      }
      const others = (
        await tx.query<{ module_id: string; module_version: string }>(
          `SELECT module_id, module_version FROM app.module_installations WHERE status <> 'retired' AND module_id <> $1`,
          [cmd.module],
        )
      ).rows.map((r) => ({ module: r.module_id, version: r.module_version }));
      const resolved = resolveModules({
        catalog: snapshot.modules.map((manifest) => ({ manifest })),
        requested: [{ module: cmd.module, range: cmd.toVersion }],
        installed: others,
        activatable: activatableStatuses(plan),
      });
      if (!resolved.ok) throw new ModuleError('upgrade_refused', 'the new version does not resolve', resolved.errors);
      const missing = resolved.plan
        .filter((p) => p.module !== cmd.module && p.action === 'install')
        .map((p) => p.module);
      if (missing.length > 0) {
        throw new ModuleError('upgrade_refused', `install these dependencies first: ${missing.join(', ')}`, missing);
      }
      // Grants follow the installed version: the registry validated the new version's defaults
      // against the role ceilings, and the old version's grants may name permissions that no longer exist.
      await tx.query(
        `UPDATE app.module_installations
            SET module_version = $2, config = $3, grants = $4, version = version + 1, updated_at = now()
          WHERE id = $1`,
        [row.id, cmd.toVersion, JSON.stringify(carried.kept), JSON.stringify(next.policy.defaultGrants)],
      );
      await logChange(tx, m, cmd.correlationId, {
        installationId: row.id,
        module: cmd.module,
        action: 'upgrade',
        from: row.status,
        to: row.status,
        version: cmd.toVersion,
        ...(carried.removed.length > 0 ? { detail: `removed overrides: ${carried.removed.join(', ')}` } : {}),
      });
      return { status: 200, body: { module: cmd.module, version: cmd.toVersion, removedOverrides: carried.removed } };
    },
  );
}

/**
 * Production entitlement gate (ADR-0020 §7). A module is enabled for a workspace only when the
 * workspace is active (a provisioning or failed workspace cannot operate), an active
 * installation exists, the tenant subscription is active, the plan includes the module, and the
 * installed version is activatable (or tested under a pre-release plan). Replaces the kernel's
 * test fixture behind the same `isEnabled` shape.
 */
export async function isEntitled(tx: Tx, workspaceId: string, moduleId: string): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1
       FROM app.module_installations i
       JOIN app.module_versions v ON v.module_id = i.module_id AND v.version = i.module_version
       JOIN app.tenant_subscriptions s ON s.tenant_id = i.tenant_id AND s.status = 'active'
       JOIN app.plan_modules pm ON pm.plan_key = s.plan_key AND pm.module_id = i.module_id
       JOIN app.plans p ON p.key = s.plan_key
       JOIN app.workspaces w ON w.tenant_id = i.tenant_id AND w.id = i.workspace_id AND w.status = 'active'
      WHERE i.workspace_id = $1 AND i.module_id = $2 AND i.status = 'active'
        AND (v.status IN ('available', 'deprecated') OR (v.status = 'tested' AND p.pre_release_allowed))
      LIMIT 1`,
    [workspaceId, moduleId],
  );
  return r.rows.length > 0;
}

export const productionEntitlementGate = {
  isEnabled: (tx: Tx, workspaceId: string, moduleId: string) => isEntitled(tx, workspaceId, moduleId),
};

/**
 * Consume `amount` of a monthly usage quota for the workspace. One conditional UPDATE decides, so two
 * concurrent consumers cannot both pass the last unit. Returns false when the quota would be exceeded.
 */
export async function consumeUsage(
  tx: Tx,
  input: {
    tenantId: string;
    workspaceId: string;
    quotaKey: string;
    periodStart: string;
    amount: number;
    limit: number;
  },
): Promise<boolean> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new Error('usage amount must be a positive integer');
  await tx.query(
    `INSERT INTO app.usage_counters (tenant_id, workspace_id, quota_key, period_start, used, limit_value)
     VALUES ($1, $2, $3, $4, 0, $5)
     ON CONFLICT (workspace_id, quota_key, period_start) DO NOTHING`,
    [input.tenantId, input.workspaceId, input.quotaKey, input.periodStart, input.limit],
  );
  const r = await tx.query(
    `UPDATE app.usage_counters SET used = used + $4
      WHERE workspace_id = $1 AND quota_key = $2 AND period_start = $3 AND used + $4 <= limit_value
      RETURNING used`,
    [input.workspaceId, input.quotaKey, input.periodStart, input.amount],
  );
  return r.rows.length === 1;
}
