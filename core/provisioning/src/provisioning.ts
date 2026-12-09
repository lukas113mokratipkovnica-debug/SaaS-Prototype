import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import { enqueue } from '@saas/events';
import type { TransactionScope } from '@saas/execution';
import { contextScope } from '@saas/execution';
import { installModules, ModuleError } from '@saas/modules';

/**
 * Zero-touch workspace provisioning saga (ADR-0020 §8). Steps run in order. Each step takes the run
 * row lock, checks it is not already recorded, runs its body and records itself in the same
 * transaction, so a repeated, resumed or concurrent run never repeats a completed step.
 *
 * Failure: the step rolls back, the run is marked `failed` with a short error code (never raw
 * database text), and the workspace becomes `failed`, which refuses module commands. `retry` moves
 * the run back to `running` while the attempt budget (max_attempts) lasts.
 *
 * Ports: assistant profiles (F4) and memory namespaces (F6) are not available yet, so those steps
 * record `skipped`. Configuration needs no overrides at provisioning time, so it records `skipped`.
 */

type DbPool = Parameters<typeof contextScope>[0];

export const PROVISIONING_STEPS = [
  'workspace',
  'subscription',
  'modules',
  'configuration',
  'assistant_profiles',
  'memory_namespace',
  'readiness',
] as const;
export type StepName = (typeof PROVISIONING_STEPS)[number];

export type ProvisioningErrorCode =
  | 'template_not_available'
  | 'unknown_plan'
  | 'plan_not_selectable'
  | 'plan_mismatch'
  | 'workspace_conflict'
  | 'owner_not_member'
  | 'readiness_failed'
  | 'not_found'
  | 'retry_not_allowed'
  | 'retry_budget_exhausted'
  | 'step_failed';

export class ProvisioningError extends Error {
  constructor(
    readonly code: ProvisioningErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProvisioningError';
  }
}

/** Identifies a run and its owner. Retry and status need only this; the run stores the rest. */
export interface RunContext {
  tenantId: string;
  workspaceId: string;
  ownerUserId: string;
  correlationId: string;
  /** Test seam: throws before a step's body to inject a failure. Production callers never pass it. */
  fault?: (step: StepName, attempt: number) => void;
}

export interface ProvisioningInput extends RunContext {
  slug: string;
  name: string;
  planKey: string;
  templateId: string;
  templateVersion: string;
}

export interface ProvisioningResult {
  status: 'running' | 'succeeded' | 'failed';
  attempts: number;
  completedSteps: StepName[];
  failedStep?: StepName;
}

interface RunRow {
  id: string;
  status: 'running' | 'succeeded' | 'failed';
  attempts: number;
  max_attempts: number;
  plan_key: string;
  template_id: string;
  template_version: string;
}

interface StepContext {
  input: RunContext;
  run: RunRow;
}

function scopeFor(pool: DbPool, input: RunContext): TransactionScope {
  return contextScope(pool, { tenantId: input.tenantId, workspaceId: input.workspaceId, userId: input.ownerUserId });
}

function workspaceConflict(): ProvisioningError {
  return new ProvisioningError('workspace_conflict', 'the workspace id or slug is already in use');
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string }).code === '23505';
}

async function lockRun(tx: Tx, workspaceId: string): Promise<RunRow | undefined> {
  const r = await tx.query<RunRow>(
    `SELECT id, status, attempts, max_attempts, plan_key, template_id, template_version
       FROM app.provisioning_runs WHERE workspace_id = $1 FOR UPDATE`,
    [workspaceId],
  );
  return r.rows[0];
}

/**
 * Whether the user is an active owner of the workspace. A run is resumed, retried or read only by
 * an owner of its own workspace, never by an owner of another workspace in the same tenant.
 */
async function isActiveOwner(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM app.memberships m
       JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id AND rb.revoked_at IS NULL
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active' AND rb.role_key = 'owner'`,
    [workspaceId, userId],
  );
  return r.rows.length > 0;
}

async function stepRecorded(tx: Tx, workspaceId: string, runId: string, step: StepName): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM app.provisioning_steps WHERE workspace_id = $1 AND run_id = $2 AND step = $3`,
    [workspaceId, runId, step],
  );
  return r.rows.length > 0;
}

async function recordStep(
  tx: Tx,
  input: RunContext,
  run: RunRow,
  step: StepName,
  outcome: 'done' | 'skipped',
): Promise<void> {
  await tx.query(
    `INSERT INTO app.provisioning_steps (tenant_id, workspace_id, run_id, step, outcome, attempt)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [input.tenantId, input.workspaceId, run.id, step, outcome, run.attempts],
  );
  await tx.query(`UPDATE app.provisioning_runs SET current_step = $2, updated_at = now() WHERE id = $1`, [
    run.id,
    step,
  ]);
}

async function templateModules(
  tx: Tx,
  templateId: string,
  version: string,
): Promise<{ module_id: string; version_range: string }[]> {
  const r = await tx.query<{ module_id: string; version_range: string }>(
    `SELECT module_id, version_range FROM app.template_modules
      WHERE template_id = $1 AND version = $2 ORDER BY module_id`,
    [templateId, version],
  );
  return r.rows;
}

/** Start a run: the workspace, the owner's membership and role, the run row and the first step, in one transaction. */
async function createRun(scope: TransactionScope, input: ProvisioningInput): Promise<void> {
  await scope(async (tx) => {
    if (await lockRun(tx, input.workspaceId)) {
      if (!(await isActiveOwner(tx, input.workspaceId, input.ownerUserId))) throw workspaceConflict();
      return;
    }
    const runId = randomUUID();
    await tx.query(
      `INSERT INTO app.workspaces (tenant_id, id, slug, name, status) VALUES ($1, $2, $3, $4, 'provisioning')`,
      [input.tenantId, input.workspaceId, input.slug, input.name],
    );
    await tx.query(
      `INSERT INTO app.memberships (tenant_id, workspace_id, user_id, status) VALUES ($1, $2, $3, 'active')`,
      [input.tenantId, input.workspaceId, input.ownerUserId],
    );
    await tx.query(
      `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by)
       VALUES ($1, $2, $3, $4, 'owner', $4)`,
      [input.tenantId, input.workspaceId, randomUUID(), input.ownerUserId],
    );
    await tx.query(
      `INSERT INTO app.provisioning_runs
         (tenant_id, workspace_id, id, template_id, template_version, plan_key, status, attempts, max_attempts, current_step)
       VALUES ($1, $2, $3, $4, $5, $6, 'running', 1, 3, 'workspace')`,
      [input.tenantId, input.workspaceId, runId, input.templateId, input.templateVersion, input.planKey],
    );
    await tx.query(
      `INSERT INTO app.provisioning_steps (tenant_id, workspace_id, run_id, step, outcome, attempt)
       VALUES ($1, $2, $3, 'workspace', 'done', 1)`,
      [input.tenantId, input.workspaceId, runId],
    );
  });
}

async function runBody(step: StepName, tx: Tx, ctx: StepContext): Promise<'done' | 'skipped'> {
  const { input, run } = ctx;
  switch (step) {
    case 'workspace':
      return 'done';
    case 'subscription': {
      await tx.query(
        `INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, 'active')
         ON CONFLICT (tenant_id) DO NOTHING`,
        [input.tenantId, run.plan_key],
      );
      const sub = await tx.query<{ plan_key: string }>(
        `SELECT plan_key FROM app.tenant_subscriptions WHERE tenant_id = $1`,
        [input.tenantId],
      );
      if (sub.rows[0]?.plan_key !== run.plan_key) {
        throw new ProvisioningError('plan_mismatch', 'the tenant is subscribed to a different plan');
      }
      return 'done';
    }
    case 'readiness': {
      const modules = await templateModules(tx, run.template_id, run.template_version);
      const active = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM app.module_installations
          WHERE status = 'active' AND module_id = ANY($1::text[])`,
        [modules.map((m) => m.module_id)],
      );
      if ((active.rows[0]?.n ?? 0) !== modules.length) {
        throw new ProvisioningError('readiness_failed', 'not every template module is active');
      }
      await tx.query(
        `UPDATE app.workspaces SET status = 'active', updated_at = now(), version = version + 1
          WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.workspaceId],
      );
      await tx.query(`UPDATE app.provisioning_runs SET status = 'succeeded', updated_at = now() WHERE id = $1`, [
        run.id,
      ]);
      await recordAudit(tx, {
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        actorType: 'user',
        actorId: input.ownerUserId,
        action: 'workspace.provisioned',
        outcome: 'success',
        targetType: 'workspace',
        targetId: input.workspaceId,
        correlationId: input.correlationId,
        metadata: { template: run.template_id, version: run.template_version, plan: run.plan_key },
      });
      await enqueue(tx, {
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        type: 'workspace.provisioned.v1',
        actorType: 'user',
        actorId: input.ownerUserId,
        correlationId: input.correlationId,
        aggregateType: 'workspace',
        aggregateId: input.workspaceId,
        payload: { template: run.template_id, version: run.template_version },
      });
      return 'done';
    }
    default:
      return 'skipped';
  }
}

/** One step: lock the run, skip when already recorded, run the body and record the step, atomically. */
async function runStep(scope: TransactionScope, input: RunContext, step: StepName): Promise<void> {
  if (step === 'modules') {
    await runModulesStep(scope, input);
    return;
  }
  await scope(async (tx) => {
    const run = await lockRun(tx, input.workspaceId);
    if (!run) throw new ProvisioningError('not_found', 'no provisioning run for this workspace');
    if (run.status !== 'running') return;
    if (await stepRecorded(tx, input.workspaceId, run.id, step)) return;
    input.fault?.(step, run.attempts);
    const outcome = await runBody(step, tx, { input, run });
    await recordStep(tx, input, run, step, outcome);
  });
}

/**
 * The modules step installs through the module engine, which opens its own idempotent transaction.
 * It runs between two short transactions instead of inside one: holding a pooled connection and the
 * run lock while waiting for a second connection could exhaust the pool under load. The install is
 * keyed per run, so a concurrent or repeated runner replays it instead of repeating it, and the step
 * is recorded once, under the run lock.
 */
async function runModulesStep(scope: TransactionScope, input: RunContext): Promise<void> {
  const pending = await scope(async (tx) => {
    const run = await lockRun(tx, input.workspaceId);
    if (!run) throw new ProvisioningError('not_found', 'no provisioning run for this workspace');
    if (run.status !== 'running' || (await stepRecorded(tx, input.workspaceId, run.id, 'modules'))) return undefined;
    return { run, modules: await templateModules(tx, run.template_id, run.template_version) };
  });
  if (!pending) return;
  const { run, modules } = pending;
  input.fault?.('modules', run.attempts);
  // The owner was verified (isActiveOwner) before any step runs. resolveActor needs an active
  // workspace, so the saga states the owner actor instead of resolving it.
  const actor: WorkspaceActor = {
    kind: 'member',
    userId: input.ownerUserId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    role: 'owner',
  };
  await installModules(scope, actor, {
    idempotencyKey: `provision-${run.id}-modules`,
    correlationId: input.correlationId,
    modules: modules.map((m) => ({ module: m.module_id, range: m.version_range })),
  });
  await scope(async (tx) => {
    const current = await lockRun(tx, input.workspaceId);
    if (current?.id !== run.id || current.status !== 'running') return;
    if (await stepRecorded(tx, input.workspaceId, run.id, 'modules')) return;
    await recordStep(tx, input, current, 'modules', 'done');
  });
}

async function snapshot(scope: TransactionScope, input: RunContext): Promise<Omit<ProvisioningResult, 'failedStep'>> {
  return scope(async (tx) => {
    const run = await tx.query<{ status: RunRow['status']; attempts: number }>(
      `SELECT status, attempts FROM app.provisioning_runs WHERE workspace_id = $1`,
      [input.workspaceId],
    );
    const row = run.rows[0];
    if (!row) throw new ProvisioningError('not_found', 'no provisioning run for this workspace');
    const steps = await tx.query<{ step: StepName }>(
      `SELECT step FROM app.provisioning_steps WHERE workspace_id = $1 ORDER BY created_at, step`,
      [input.workspaceId],
    );
    return { status: row.status, attempts: row.attempts, completedSteps: steps.rows.map((s) => s.step) };
  });
}

async function recordFailure(
  scope: TransactionScope,
  input: RunContext,
  step: StepName,
  error: unknown,
): Promise<void> {
  const code = error instanceof ProvisioningError || error instanceof ModuleError ? error.code : 'step_failed';
  await scope(async (tx) => {
    await tx.query(
      `UPDATE app.provisioning_runs
          SET status = 'failed', current_step = $2, last_error = $3, updated_at = now()
        WHERE workspace_id = $1 AND status = 'running'`,
      [input.workspaceId, step, `${step}: ${code}`],
    );
    await tx.query(
      `UPDATE app.workspaces SET status = 'failed', updated_at = now(), version = version + 1
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.workspaceId],
    );
  });
}

async function runSteps(pool: DbPool, input: RunContext): Promise<ProvisioningResult> {
  const scope = scopeFor(pool, input);
  let failedStep: StepName | undefined;
  for (const step of PROVISIONING_STEPS) {
    const current = await snapshot(scope, input);
    if (current.status !== 'running') break;
    try {
      await runStep(scope, input, step);
    } catch (error) {
      failedStep = step;
      await recordFailure(scope, input, step, error);
      break;
    }
  }
  const final = await snapshot(scope, input);
  return { ...final, ...(failedStep ? { failedStep } : {}) };
}

/**
 * Start provisioning a workspace for a tenant owner. Repeated calls resume the same run; a run that
 * already failed is returned as failed (use `retryProvisioning`).
 */
export async function provisionWorkspace(pool: DbPool, input: ProvisioningInput): Promise<ProvisioningResult> {
  const scope = scopeFor(pool, input);
  await scope(async (tx) => {
    const template = await tx.query<{ status: string }>(
      `SELECT status FROM app.template_versions WHERE template_id = $1 AND version = $2`,
      [input.templateId, input.templateVersion],
    );
    if (template.rows[0]?.status !== 'available') {
      throw new ProvisioningError('template_not_available', 'the template version is not available');
    }
    const plan = await tx.query<{ pre_release_allowed: boolean }>(
      `SELECT pre_release_allowed FROM app.plans WHERE key = $1`,
      [input.planKey],
    );
    const row = plan.rows[0];
    if (!row) throw new ProvisioningError('unknown_plan', 'the plan does not exist');
    // One subscription per tenant: a later workspace uses the tenant's plan. Checked before anything
    // is written, so a mismatch never leaves a failed workspace behind.
    const sub = await tx.query<{ plan_key: string }>(
      `SELECT plan_key FROM app.tenant_subscriptions WHERE tenant_id = $1`,
      [input.tenantId],
    );
    const current = sub.rows[0]?.plan_key;
    if (current !== undefined && current !== input.planKey) {
      throw new ProvisioningError('plan_mismatch', 'the tenant is subscribed to a different plan');
    }
    // A pre-release plan activates `tested` modules. The platform assigns it to pilot tenants; a
    // tenant never selects it for itself (ADR-0020 §7). A pilot tenant keeps using the plan it has.
    if (row.pre_release_allowed && current !== input.planKey) {
      throw new ProvisioningError('plan_not_selectable', 'this plan is assigned by the platform, not selected');
    }
  });
  try {
    await createRun(scope, input);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A concurrent start by an owner of this workspace created it first: resume its run. Otherwise
    // the id or slug belongs to another workspace, which is never resumed by someone else: refuse.
    const resumable = await scope(
      async (tx) =>
        (await lockRun(tx, input.workspaceId)) !== undefined &&
        (await isActiveOwner(tx, input.workspaceId, input.ownerUserId)),
    );
    if (!resumable) throw workspaceConflict();
  }
  return runSteps(pool, input);
}

/** Retry a failed run while its attempt budget lasts. Refused for other states and for other tenants. */
export async function retryProvisioning(pool: DbPool, input: RunContext): Promise<ProvisioningResult> {
  const scope = scopeFor(pool, input);
  await scope(async (tx) => {
    const run = await lockRun(tx, input.workspaceId);
    if (!run || !(await isActiveOwner(tx, input.workspaceId, input.ownerUserId))) {
      throw new ProvisioningError('not_found', 'no provisioning run for this workspace');
    }
    if (run.status !== 'failed') throw new ProvisioningError('retry_not_allowed', 'only a failed run can be retried');
    if (run.attempts >= run.max_attempts) {
      throw new ProvisioningError('retry_budget_exhausted', 'the attempt budget for this run is used up');
    }
    await tx.query(
      `UPDATE app.provisioning_runs SET status = 'running', attempts = attempts + 1, last_error = NULL, updated_at = now()
        WHERE id = $1`,
      [run.id],
    );
    await tx.query(
      `UPDATE app.workspaces SET status = 'provisioning', updated_at = now(), version = version + 1
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.workspaceId],
    );
  });
  return runSteps(pool, input);
}

/** The run's state for its owner: status, attempts, completed steps. A read; it changes nothing. */
export async function provisioningStatus(pool: DbPool, input: RunContext): Promise<ProvisioningResult> {
  const scope = scopeFor(pool, input);
  await scope(async (tx) => {
    if (!(await isActiveOwner(tx, input.workspaceId, input.ownerUserId))) {
      throw new ProvisioningError('not_found', 'no provisioning run for this workspace');
    }
  });
  return { ...(await snapshot(scope, input)) };
}
