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
  | 'subscription_inactive'
  | 'request_mismatch'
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
  fault?: (step: StepName, attempt: number) => void | Promise<void>;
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
 * Whether the user is an active owner of the workspace: an active user with an active membership
 * and an unrevoked owner binding, in an active tenant. A run is resumed, retried, read or advanced
 * only by an owner of its own workspace, never by an owner of another workspace in the same tenant.
 * Every step checks it again under the run lock (review R4), so a deactivated user, a revoked owner
 * or a suspended tenant stops the saga at its next step.
 */
async function isActiveOwner(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM app.memberships m
       JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id AND rb.revoked_at IS NULL
       JOIN app.users u ON u.id = m.user_id AND u.status = 'active'
       JOIN app.tenants t ON t.id = m.tenant_id AND t.status = 'active'
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active' AND rb.role_key = 'owner'`,
    [workspaceId, userId],
  );
  return r.rows.length > 0;
}

async function requireActiveOwner(tx: Tx, input: RunContext): Promise<void> {
  if (!(await isActiveOwner(tx, input.workspaceId, input.ownerUserId))) {
    throw new ProvisioningError('owner_not_member', 'the owner is no longer an active owner of this workspace');
  }
}

/**
 * A repeated or concurrent start resumes the existing run only when it asks for the same thing
 * (review R5): the same plan, template version and slug. An idempotent retry never changes what is
 * provisioned, and a different request with the same workspace id is refused, not silently merged.
 */
async function requireSameRequest(tx: Tx, run: RunRow, input: ProvisioningInput): Promise<void> {
  const ws = await tx.query<{ slug: string }>(`SELECT slug FROM app.workspaces WHERE tenant_id = $1 AND id = $2`, [
    input.tenantId,
    input.workspaceId,
  ]);
  if (
    run.plan_key !== input.planKey ||
    run.template_id !== input.templateId ||
    run.template_version !== input.templateVersion ||
    ws.rows[0]?.slug !== input.slug
  ) {
    throw new ProvisioningError('request_mismatch', 'this workspace is already being provisioned with other settings');
  }
}

/**
 * Fix the tenant's subscription inside the transaction that creates the workspace (review R3). The
 * subscription row is locked, or created and then locked, so two first provisionings with different
 * plans serialize on it: one wins, the other gets plan_mismatch and writes nothing. A suspended
 * subscription is refused here too, before any workspace exists.
 */
async function fixSubscription(tx: Tx, input: ProvisioningInput): Promise<void> {
  const plan = await tx.query<{ pre_release_allowed: boolean }>(
    `SELECT pre_release_allowed FROM app.plans WHERE key = $1`,
    [input.planKey],
  );
  const planRow = plan.rows[0];
  if (!planRow) throw new ProvisioningError('unknown_plan', 'the plan does not exist');
  const lock = () =>
    tx.query<{ plan_key: string; status: string }>(
      `SELECT plan_key, status FROM app.tenant_subscriptions WHERE tenant_id = $1 FOR UPDATE`,
      [input.tenantId],
    );
  let sub = (await lock()).rows[0];
  if (!sub) {
    // A pre-release plan is assigned by the platform, never selected by a tenant (ADR-0020 §7).
    if (planRow.pre_release_allowed) {
      throw new ProvisioningError('plan_not_selectable', 'this plan is assigned by the platform, not selected');
    }
    // A concurrent first provisioning may insert first: the insert then waits for it and does
    // nothing, and the second lock reads the row that won.
    await tx.query(
      `INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, 'active')
       ON CONFLICT (tenant_id) DO NOTHING`,
      [input.tenantId, input.planKey],
    );
    sub = (await lock()).rows[0];
  }
  if (!sub) throw new ProvisioningError('step_failed', 'the subscription could not be recorded');
  if (sub.status !== 'active') {
    throw new ProvisioningError('subscription_inactive', 'the tenant subscription is not active');
  }
  if (sub.plan_key !== input.planKey) {
    throw new ProvisioningError('plan_mismatch', 'the tenant is subscribed to a different plan');
  }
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

/**
 * Audit record and outbox event for a change of the run's state (review RR-5), in the caller's
 * transaction: the start (which also grants the owner binding), a retry and a failure.
 */
async function recordRunEvent(
  tx: Tx,
  input: RunContext,
  name: 'provisioning_started' | 'provisioning_retried' | 'provisioning_failed',
  metadata: Record<string, string | number>,
): Promise<void> {
  await recordAudit(tx, {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    actorType: 'user',
    actorId: input.ownerUserId,
    action: `workspace.${name}`,
    outcome: name === 'provisioning_failed' ? 'failure' : 'success',
    targetType: 'workspace',
    targetId: input.workspaceId,
    correlationId: input.correlationId,
    metadata,
  });
  await enqueue(tx, {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    type: `workspace.${name}.v1`,
    actorType: 'user',
    actorId: input.ownerUserId,
    correlationId: input.correlationId,
    aggregateType: 'workspace',
    aggregateId: input.workspaceId,
    payload: metadata,
  });
}

/** Start a run: the workspace, the owner's membership and role, the run row and the first step, in one transaction. */
async function createRun(scope: TransactionScope, input: ProvisioningInput): Promise<void> {
  await scope(async (tx) => {
    const existing = await lockRun(tx, input.workspaceId);
    if (existing) {
      if (!(await isActiveOwner(tx, input.workspaceId, input.ownerUserId))) throw workspaceConflict();
      await requireSameRequest(tx, existing, input);
      return;
    }
    await fixSubscription(tx, input);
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
    await recordRunEvent(tx, input, 'provisioning_started', {
      plan: input.planKey,
      template: input.templateId,
      version: input.templateVersion,
    });
  });
}

async function runBody(step: StepName, tx: Tx, ctx: StepContext): Promise<'done' | 'skipped'> {
  const { input, run } = ctx;
  switch (step) {
    case 'workspace':
      return 'done';
    case 'subscription': {
      // The subscription was fixed when the run was created (fixSubscription); this step confirms
      // it is still active and on the run's plan, since it may have changed before a retry.
      const sub = await tx.query<{ plan_key: string; status: string }>(
        `SELECT plan_key, status FROM app.tenant_subscriptions WHERE tenant_id = $1 FOR UPDATE`,
        [input.tenantId],
      );
      const row = sub.rows[0];
      if (!row) throw new ProvisioningError('step_failed', 'the tenant has no subscription');
      if (row.status !== 'active') {
        throw new ProvisioningError('subscription_inactive', 'the tenant subscription is not active');
      }
      if (row.plan_key !== run.plan_key) {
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
    await requireActiveOwner(tx, input);
    await input.fault?.(step, run.attempts);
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
    await requireActiveOwner(tx, input);
    return { run, modules: await templateModules(tx, run.template_id, run.template_version) };
  });
  if (!pending) return;
  const { run, modules } = pending;
  await input.fault?.('modules', run.attempts);
  // The owner was verified (requireActiveOwner) under the run lock just above. resolveActor needs an
  // active workspace, so the saga states the owner actor instead of resolving it.
  const actor: WorkspaceActor = {
    kind: 'member',
    userId: input.ownerUserId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    role: 'owner',
  };
  // The install runs in its own transaction, so the owner is checked again inside it (review RR-4):
  // an owner revoked or deactivated between the two transactions installs nothing.
  const ownerScope: TransactionScope = (fn) =>
    scope(async (tx) => {
      await requireActiveOwner(tx, input);
      return fn(tx);
    });
  await installModules(ownerScope, actor, {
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
    const failed = await tx.query(
      `UPDATE app.provisioning_runs
          SET status = 'failed', current_step = $2, last_error = $3, updated_at = now()
        WHERE workspace_id = $1 AND status = 'running'`,
      [input.workspaceId, step, `${step}: ${code}`],
    );
    if ((failed.rowCount ?? 0) > 0) await recordRunEvent(tx, input, 'provisioning_failed', { step, code });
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
    const plan = await tx.query<{ pre_release_allowed: boolean }>(
      `SELECT pre_release_allowed FROM app.plans WHERE key = $1`,
      [input.planKey],
    );
    const row = plan.rows[0];
    if (!row) throw new ProvisioningError('unknown_plan', 'the plan does not exist');
    // One subscription per tenant: a later workspace uses the tenant's plan. This early check gives a
    // clear answer before anything is written; createRun decides again under the subscription lock
    // (fixSubscription), which is what holds under concurrency (review R3).
    const sub = await tx.query<{ plan_key: string; status: string }>(
      `SELECT plan_key, status FROM app.tenant_subscriptions WHERE tenant_id = $1`,
      [input.tenantId],
    );
    const current = sub.rows[0]?.plan_key;
    if (current !== undefined && current !== input.planKey) {
      throw new ProvisioningError('plan_mismatch', 'the tenant is subscribed to a different plan');
    }
    if (sub.rows[0] && sub.rows[0].status !== 'active') {
      throw new ProvisioningError('subscription_inactive', 'the tenant subscription is not active');
    }
    // A pre-release plan activates `tested` modules. The platform assigns it to pilot tenants; a
    // tenant never selects it for itself (ADR-0020 §7). A pilot tenant keeps using the plan it has.
    if (row.pre_release_allowed && current !== input.planKey) {
      throw new ProvisioningError('plan_not_selectable', 'this plan is assigned by the platform, not selected');
    }
    // Templates follow the module rule: `available` for everyone, `tested` only under the
    // pre-release plan a pilot tenant already holds (checked above), never anything earlier.
    const template = await tx.query<{ status: string }>(
      `SELECT status FROM app.template_versions WHERE template_id = $1 AND version = $2`,
      [input.templateId, input.templateVersion],
    );
    const status = template.rows[0]?.status;
    if (status !== 'available' && !(status === 'tested' && row.pre_release_allowed)) {
      throw new ProvisioningError('template_not_available', 'the template version is not available');
    }
  });
  try {
    await createRun(scope, input);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A concurrent start by an owner of this workspace created it first: resume its run. Otherwise
    // the id or slug belongs to another workspace, which is never resumed by someone else: refuse.
    await scope(async (tx) => {
      const run = await lockRun(tx, input.workspaceId);
      if (!run || !(await isActiveOwner(tx, input.workspaceId, input.ownerUserId))) throw workspaceConflict();
      await requireSameRequest(tx, run, input);
    });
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
    await recordRunEvent(tx, input, 'provisioning_retried', { attempt: run.attempts + 1 });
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
