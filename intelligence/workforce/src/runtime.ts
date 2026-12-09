import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';
import type { ChatMessage, ModelEntry, ModelGateway, ModelRegistry, ProcessingScope } from '@saas/intel-gateway';
import { DEFAULT_LANGUAGE, LANGUAGES, route } from '@saas/intel-gateway';
import type { AnyTool, GuardDecision, ToolRegistry, TrustedApproval } from '@saas/intel-tools';
import { actionHash, argsHash, decide } from '@saas/intel-tools';
import type { ModuleDeps } from '@saas/module-kernel';
import {
  conflict,
  DomainError,
  forbidden,
  hasModulePermission,
  isDomainError,
  loadSettings,
  notFound,
  validation,
} from '@saas/module-kernel';
import { resolveActor, withWorkspace, WorkspaceAccessDeniedError } from '@saas/tenancy';
import { z } from 'zod';
import {
  customerTurn,
  intentJsonSchema,
  parseIntent,
  PROMPT_VERSION,
  serverNoticeTurn,
  systemPrompt,
  toolResultTurn,
} from './intent.js';
import { retrieveKnowledge } from './knowledge.js';
import type { AgentProfile } from './profiles.js';
import { loadProfile } from './profiles.js';

/**
 * Task runtime: the execution pipeline of spec §12 / Phase 04 §3:
 *
 *   authenticated ingress (caller) → workspace membership (withWorkspace) → normalize + dedup
 *   (submitTask) → task record → approved model route → execution ownership (lease + fencing)
 *   → scoped context → structured intent → schema validation → trusted policy check (Policy
 *   Guard) → risk/approval → domain transaction (module command, step idempotency key) →
 *   receipt/audit/outbox (module) + agent step/audit → checkpoint → result.
 *
 * The delegating member is re-resolved from the database at every step; the agent never acts with
 * more than that member's current permissions, intersected with the profile's tool allowlist.
 */
export interface WorkforceEnv {
  pool: Pool;
  deps: ModuleDeps;
  tools: ToolRegistry;
  models: ModelRegistry;
  gateway: ModelGateway;
  /** Identifies this executor in leases (e.g. host:pid). */
  workerId: string;
  /** Development/test configuration only: allow registry `candidate` models. */
  allowCandidates: boolean;
  /** Strictest processing scope the workspace data may go to. */
  allowedScope: ProcessingScope;
  modelTimeoutMs?: number;
  maxOutputTokens?: number;
  now?: () => Date;
}

export type Access = { userId: string; workspaceId: string; correlationId: string };

export const DETERMINISTIC_JOBS = ['low_stock_followup', 'availability_lookup'] as const;

// English is the only application language (Amendment V2.2, ADR-0019): a new task may only name
// `en`, or omit the locale. The customer may still write in any language; the reply is English.
const ConversationInput = z
  .object({ message: z.string().trim().min(1).max(2000), locale: z.enum(LANGUAGES).default('en') })
  .strict();
// Tasks stored before ADR-0019 may name another locale. They are kept and still run, in English.
const StoredConversationInput = z
  .object({ message: z.string().trim().min(1).max(2000), locale: z.string().max(16).optional() })
  .strict()
  .transform(({ message }) => ({ message }));
const DeterministicInput = z
  .object({
    job: z.enum(DETERMINISTIC_JOBS),
    params: z.record(z.string(), z.union([z.string().max(100), z.number()])).default({}),
  })
  .strict();

export type TaskStatus = 'queued' | 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'denied' | 'cancelled';

export interface TaskView {
  id: string;
  profileId: string;
  status: TaskStatus;
  kind: 'deterministic' | 'conversation';
  result: unknown;
  errorCode: string | null;
  stepsUsed: number;
  toolCallsUsed: number;
  tokensUsed: number;
  fencingToken: number;
  correlationId: string;
}

interface TaskRow {
  id: string;
  tenant_id: string;
  profile_id: string;
  initiator_user_id: string;
  kind: 'deterministic' | 'conversation';
  input: unknown;
  status: TaskStatus;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  fencing_token: string;
  steps_used: number;
  tool_calls_used: number;
  tokens_used: number;
  deadline_at: Date;
  result: unknown;
  error_code: string | null;
  correlation_id: string;
  checkpoint_version: number;
}

const TASK_COLUMNS = `id, tenant_id, profile_id, initiator_user_id, kind, input, status, lease_owner, lease_expires_at,
  fencing_token, steps_used, tool_calls_used, tokens_used, deadline_at, result, error_code, correlation_id,
  checkpoint_version`;

function toView(r: TaskRow): TaskView {
  return {
    id: r.id,
    profileId: r.profile_id,
    status: r.status,
    kind: r.kind,
    result: r.result,
    errorCode: r.error_code,
    stepsUsed: r.steps_used,
    toolCallsUsed: r.tool_calls_used,
    tokensUsed: r.tokens_used,
    fencingToken: Number(r.fencing_token),
    correlationId: r.correlation_id,
  };
}

async function loadTask(tx: Tx, workspaceId: string, taskId: string, lock: boolean): Promise<TaskRow | null> {
  const { rows } = await tx.query<TaskRow>(
    `SELECT ${TASK_COLUMNS} FROM app.agent_tasks WHERE workspace_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
    [workspaceId, taskId],
  );
  return rows[0] ?? null;
}

async function isOnAllowlist(tx: Tx, workspaceId: string, profileId: string, userId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1 FROM app.agent_profile_users
      WHERE workspace_id = $1 AND profile_id = $2 AND user_id = $3 AND revoked_at IS NULL`,
    [workspaceId, profileId, userId],
  );
  return rows.length === 1;
}

// ---- Ingress: submit -------------------------------------------------------------------------

export interface SubmitInput {
  profileId: string;
  /** Client-chosen key; a repeated submission returns the existing task. */
  dedupKey: string;
  kind: 'deterministic' | 'conversation';
  input: unknown;
}

export async function submitTask(
  env: WorkforceEnv,
  access: Access,
  submit: SubmitInput,
): Promise<{ task: TaskView; deduplicated: boolean }> {
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(submit.dedupKey)) {
    throw validation('invalid_dedup_key', 'dedupKey must be 8-128 characters [A-Za-z0-9._:-]');
  }
  const parsed =
    submit.kind === 'conversation'
      ? ConversationInput.safeParse(submit.input)
      : DeterministicInput.safeParse(submit.input);
  if (!parsed.success) throw validation('invalid_task_input', parsed.error.issues[0]?.message ?? 'invalid input');
  return withWorkspace(env.pool, access, async (tx, actor) => {
    if (actor.kind !== 'member') throw forbidden('support_access_cannot_delegate', 'support access cannot start tasks');
    const profile = await loadProfile(tx, actor.workspaceId, submit.profileId);
    if (!profile) throw notFound('agent_profile');
    if (profile.status !== 'active') throw conflict('profile_not_active', 'this assistant is not active');
    if (profile.visibility === 'private' && !(await isOnAllowlist(tx, actor.workspaceId, profile.id, actor.userId))) {
      throw notFound('agent_profile');
    }
    if ((profile.routeClass === 'deterministic') !== (submit.kind === 'deterministic')) {
      throw validation('kind_mismatch', 'this assistant does not take this kind of task');
    }
    const id = randomUUID();
    const { rows } = await tx.query<TaskRow>(
      `INSERT INTO app.agent_tasks (tenant_id, workspace_id, id, profile_id, initiator_user_id, dedup_key, kind, input,
         status, deadline_at, correlation_id, retain_until)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', now() + make_interval(secs => $9::int / 1000.0), $10,
         now() + interval '30 days')
       ON CONFLICT (workspace_id, profile_id, initiator_user_id, dedup_key) DO NOTHING
       RETURNING ${TASK_COLUMNS}`,
      [
        actor.tenantId,
        actor.workspaceId,
        id,
        profile.id,
        actor.userId,
        submit.dedupKey,
        submit.kind,
        JSON.stringify(parsed.data),
        profile.taskTimeoutMs,
        `agent-task:${id}`,
      ],
    );
    if (rows[0]) return { task: toView(rows[0]), deduplicated: false };
    const existing = await tx.query<TaskRow>(
      `SELECT ${TASK_COLUMNS} FROM app.agent_tasks
        WHERE workspace_id = $1 AND profile_id = $2 AND initiator_user_id = $3 AND dedup_key = $4`,
      [actor.workspaceId, profile.id, actor.userId, submit.dedupKey],
    );
    const row = existing.rows[0];
    if (!row) throw conflict('dedup_race', 'retry');
    return { task: toView(row), deduplicated: true };
  });
}

// ---- Execution ownership ---------------------------------------------------------------------

interface Run {
  env: WorkforceEnv;
  access: Access;
  tenantId: string;
  task: TaskRow;
  profile: AgentProfile;
  lease: { owner: string; fencingToken: number };
  messages: ChatMessage[];
}

/**
 * Take execution ownership: one atomic conditional update under the profile row lock, so the
 * profile's concurrency limit (default 1 active task per logical agent) holds under concurrent
 * starts. A running task whose lease expired can be taken over; the fencing token increases, so
 * the old holder's later writes are rejected (F5 builds cross-zone takeover on this interface).
 */
export async function acquireLease(
  env: WorkforceEnv,
  access: Access,
  taskId: string,
): Promise<{ task: TaskRow; profile: AgentProfile; lease: Run['lease']; tenantId: string }> {
  const owned = await withWorkspace(env.pool, access, async (tx, actor) => {
    const peek = await loadTask(tx, actor.workspaceId, taskId, false);
    if (!peek || peek.initiator_user_id !== actor.userId) throw notFound('agent_task');
    const profile = await loadProfile(tx, actor.workspaceId, peek.profile_id, true);
    if (!profile) throw notFound('agent_profile');
    const task = await loadTask(tx, actor.workspaceId, taskId, true);
    if (!task) throw notFound('agent_task');
    const takeover =
      task.status === 'running' && task.lease_expires_at !== null && task.lease_expires_at.getTime() <= Date.now();
    if (task.status !== 'queued' && !takeover) throw conflict('task_not_startable', `task is ${task.status}`);
    const { rows: busy } = await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM app.agent_tasks
        WHERE workspace_id = $1 AND profile_id = $2 AND id <> $3 AND status = 'running' AND lease_expires_at > now()`,
      [actor.workspaceId, profile.id, taskId],
    );
    if (Number(busy[0]?.n ?? 0) >= profile.maxConcurrency) {
      throw conflict('agent_busy', 'this assistant is working on another task; try again shortly');
    }
    const { rows: spent } = await tx.query<{ tokens: string | null }>(
      `SELECT sum(tokens_in + tokens_out) AS tokens FROM app.ai_usage_ledger
        WHERE workspace_id = $1 AND profile_id = $2 AND occurred_at >= date_trunc('day', now())`,
      [actor.workspaceId, profile.id],
    );
    if (Number(spent[0]?.tokens ?? 0) >= profile.dailyTokenBudget && profile.routeClass !== 'deterministic') {
      // Commit the refusal, then report it (throwing here would roll the status back).
      await tx.query(
        `UPDATE app.agent_tasks SET status = 'failed', error_code = 'daily_budget_exhausted', finished_at = now(),
                updated_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, taskId],
      );
      return null;
    }
    const { rows } = await tx.query<TaskRow>(
      `UPDATE app.agent_tasks
          SET status = 'running', lease_owner = $3,
              lease_expires_at = now() + make_interval(secs => $4::int / 1000.0),
              deadline_at = now() + make_interval(secs => $4::int / 1000.0),
              fencing_token = fencing_token + 1, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2
        RETURNING ${TASK_COLUMNS}`,
      [actor.workspaceId, taskId, env.workerId, profile.taskTimeoutMs],
    );
    const updated = rows[0];
    if (!updated) throw conflict('task_not_startable', 'task changed');
    return {
      task: updated,
      profile,
      lease: { owner: env.workerId, fencingToken: Number(updated.fencing_token) },
      tenantId: actor.tenantId,
    };
  });
  if (owned === null) throw conflict('daily_budget_exhausted', 'this assistant used its daily budget');
  return owned;
}

/** Lock the task and check that this run still owns it. Every runtime write goes through here. */
async function lockOwned(tx: Tx, run: Run): Promise<TaskRow> {
  const task = await loadTask(tx, run.access.workspaceId, run.task.id, true);
  if (
    !task ||
    task.lease_owner !== run.lease.owner ||
    Number(task.fencing_token) !== run.lease.fencingToken ||
    task.status !== 'running'
  ) {
    throw new LeaseLostError();
  }
  return task;
}

export class LeaseLostError extends Error {
  constructor() {
    super('execution ownership lost (stale fencing token, cancelled or taken over)');
    this.name = 'LeaseLostError';
  }
}

interface StepRecord {
  kind:
    | 'route'
    | 'model_call'
    | 'intent'
    | 'tool_call'
    | 'denial'
    | 'approval_request'
    | 'approval_used'
    | 'retrieval'
    | 'result'
    | 'error';
  outcome: 'ok' | 'denied' | 'invalid' | 'failed' | 'pending' | 'replayed';
  toolId?: string | null;
  argsHash?: string | null;
  reason?: string | null;
  modelId?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  latencyMs?: number | null;
  receiptKey?: string | null;
}

async function appendStep(tx: Tx, run: Run, step: StepRecord): Promise<number> {
  const { rows } = await tx.query<{ seq: number }>(
    `INSERT INTO app.agent_task_steps (tenant_id, workspace_id, task_id, seq, kind, tool_id, args_hash, outcome, reason,
       model_id, tokens_in, tokens_out, latency_ms, receipt_key, fencing_token)
     SELECT $1, $2, $3, coalesce(max(seq), 0) + 1, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
       FROM app.agent_task_steps WHERE workspace_id = $2 AND task_id = $3
     RETURNING seq`,
    [
      run.tenantId,
      run.access.workspaceId,
      run.task.id,
      step.kind,
      step.toolId ?? null,
      step.argsHash ?? null,
      step.outcome,
      step.reason ?? null,
      step.modelId ?? null,
      step.tokensIn ?? null,
      step.tokensOut ?? null,
      step.latencyMs ?? null,
      step.receiptKey ?? null,
      run.lease.fencingToken,
    ],
  );
  await tx.query(
    `UPDATE app.agent_tasks SET steps_used = steps_used + 1, updated_at = now(), version = version + 1
      WHERE workspace_id = $1 AND id = $2`,
    [run.access.workspaceId, run.task.id],
  );
  return rows[0]?.seq ?? 0;
}

/** A write in the task's workspace context that does not depend on the delegator still being a member. */
function inTaskContext<T>(run: Run, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withContext(run.env.pool, { tenantId: run.tenantId, workspaceId: run.access.workspaceId }, fn);
}

async function finish(
  run: Run,
  status: 'succeeded' | 'failed' | 'denied' | 'awaiting_approval',
  outcome: { result?: unknown; errorCode?: string },
): Promise<void> {
  await inTaskContext(run, async (tx) => {
    await lockOwned(tx, run);
    await appendStep(tx, run, {
      kind: status === 'succeeded' ? 'result' : status === 'awaiting_approval' ? 'approval_request' : 'error',
      outcome:
        status === 'succeeded'
          ? 'ok'
          : status === 'awaiting_approval'
            ? 'pending'
            : status === 'denied'
              ? 'denied'
              : 'failed',
      reason: outcome.errorCode ?? null,
    });
    const terminal = status !== 'awaiting_approval';
    await tx.query(
      `UPDATE app.agent_tasks
          SET status = $3, result = $4, error_code = $5, lease_owner = NULL, lease_expires_at = NULL,
              finished_at = CASE WHEN $6 THEN now() ELSE NULL END,
              checkpoint = $7, checkpoint_version = checkpoint_version + 1,
              updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2`,
      [
        run.access.workspaceId,
        run.task.id,
        status,
        outcome.result === undefined ? null : JSON.stringify(outcome.result),
        outcome.errorCode ?? null,
        terminal,
        JSON.stringify({ promptVersion: PROMPT_VERSION, phase: status, at: new Date().toISOString() }),
      ],
    );
  });
}

// ---- Tool gateway ----------------------------------------------------------------------------

/** Reasons after which the task stops instead of telling the model and continuing. */
const TERMINAL_DENIALS = new Set([
  'policy_version_mismatch',
  'profile_not_active',
  'delegator_not_a_member',
  'stale_lease',
  'deadline_exceeded',
  'tool_call_budget_exhausted',
  'task_not_running',
]);

export type ToolOutcome =
  | { kind: 'ok'; result: unknown; replayed: boolean }
  | { kind: 'denied'; reason: string; terminal: boolean }
  | { kind: 'invalid'; reason: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'awaiting_approval'; approvalId: string };

async function auditAgent(
  tx: Tx,
  run: Run,
  action: string,
  outcome: 'success' | 'denied',
  metadata: Record<string, string>,
) {
  await recordAudit(tx, {
    tenantId: run.tenantId,
    workspaceId: run.access.workspaceId,
    actorType: 'agent',
    actorId: run.profile.id,
    action,
    outcome,
    targetType: 'agent_task',
    targetId: run.task.id,
    correlationId: run.task.correlation_id,
    metadata,
  });
}

/**
 * Validate, authorize and execute one tool call. The trusted context (delegator, profile, task,
 * lease, entitlement, approval) is loaded here from the database, inside the transaction that
 * holds the task row lock for the whole call; the module's own transaction runs while that lock is
 * held, so a cancel or lease takeover cannot interleave between the check and the effect.
 */
export async function callTool(run: Run, toolId: string, rawArgs: unknown): Promise<ToolOutcome> {
  const tool: AnyTool | undefined = run.env.tools.get(toolId);
  const parsedArgs = tool?.input.safeParse(rawArgs);
  if (tool && parsedArgs && !parsedArgs.success) {
    await inTaskContext(run, async (tx) => {
      await lockOwned(tx, run);
      await appendStep(tx, run, {
        kind: 'intent',
        outcome: 'invalid',
        toolId,
        argsHash: argsHash(rawArgs),
        reason: 'invalid_arguments',
      });
    });
    return { kind: 'invalid', reason: 'invalid_arguments' };
  }
  const args: unknown = parsedArgs?.success ? parsedArgs.data : rawArgs;
  const hash = actionHash(toolId, run.access.workspaceId, run.task.id, args);
  const now = run.env.now?.() ?? new Date();

  const decideAndRun = async (tx: Tx, actor: WorkspaceActor | null): Promise<ToolOutcome> => {
    const task = await loadTask(tx, run.access.workspaceId, run.task.id, true);
    const profile = await loadProfile(tx, run.access.workspaceId, run.profile.id);
    if (!task || !profile) return { kind: 'denied', reason: 'task_not_running', terminal: true };
    const { rows: used } = await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM app.agent_task_steps
        WHERE workspace_id = $1 AND task_id = $2 AND kind = 'tool_call' AND tool_id = $3`,
      [run.access.workspaceId, run.task.id, toolId],
    );
    const { rows: approvalRows } = await tx.query<{
      id: string;
      status: TrustedApproval['status'];
      expires_at: Date;
      decided_by: string | null;
    }>(
      `SELECT id, status, expires_at, decided_by FROM app.agent_approvals
        WHERE workspace_id = $1 AND task_id = $2 AND action_hash = $3 AND status IN ('pending', 'approved')
        FOR UPDATE`,
      [run.access.workspaceId, run.task.id, hash],
    );
    const approvalRow = approvalRows[0];
    let approval: TrustedApproval | null = null;
    if (approvalRow) {
      const approver = approvalRow.decided_by
        ? await resolveActor(tx, approvalRow.decided_by, run.access.workspaceId)
        : null;
      approval = { status: approvalRow.status, expiresAt: approvalRow.expires_at, approver };
    }
    const entitled = tool
      ? await run.env.deps.entitlements.isEnabled(tx, run.access.workspaceId, tool.moduleId)
      : false;
    const decision: GuardDecision = decide({
      tool,
      profile: {
        id: profile.id,
        status: profile.status,
        tier: profile.tier,
        autonomy: profile.autonomy,
        visibility: profile.visibility,
        allowedTools: profile.allowedTools,
        policyVersion: profile.policyVersion,
        maxToolCalls: profile.maxToolCalls,
      },
      actor,
      onAllowlist: actor ? await isOnAllowlist(tx, run.access.workspaceId, profile.id, actor.userId) : false,
      entitled,
      task: {
        id: task.id,
        initiatorUserId: task.initiator_user_id,
        status: task.status,
        leaseOwner: task.lease_owner,
        leaseExpiresAt: task.lease_expires_at,
        fencingToken: Number(task.fencing_token),
        toolCallsUsed: task.tool_calls_used,
        callsOfThisTool: Number(used[0]?.n ?? 0),
        deadlineAt: task.deadline_at,
      },
      lease: run.lease,
      input: args,
      approval,
      now,
    });

    if (decision.decision === 'deny') {
      await appendStep(tx, run, {
        kind: 'denial',
        outcome: 'denied',
        toolId: toolId.slice(0, 80),
        argsHash: argsHash(args),
        reason: decision.reason,
      });
      await auditAgent(tx, run, 'agent.tool_denied', 'denied', { tool: toolId.slice(0, 80), reason: decision.reason });
      return { kind: 'denied', reason: decision.reason, terminal: TERMINAL_DENIALS.has(decision.reason) };
    }
    if (decision.decision === 'needs_approval') {
      let approvalId = approvalRow?.id;
      if (!approvalId) {
        approvalId = randomUUID();
        await tx.query(
          `INSERT INTO app.agent_approvals (tenant_id, workspace_id, id, task_id, tool_id, action_hash, arguments, status, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', now() + interval '24 hours')`,
          [run.tenantId, run.access.workspaceId, approvalId, run.task.id, toolId, hash, JSON.stringify(args)],
        );
      }
      await appendStep(tx, run, {
        kind: 'approval_request',
        outcome: 'pending',
        toolId,
        argsHash: argsHash(args),
        reason: decision.reason,
      });
      return { kind: 'awaiting_approval', approvalId };
    }

    // Allowed. Count the call, consume a used approval (single use), then run the module command
    // while the task row stays locked by this transaction.
    if (!tool || !actor) return { kind: 'denied', reason: 'task_not_running', terminal: true };
    await tx.query(
      `UPDATE app.agent_tasks SET tool_calls_used = tool_calls_used + 1, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND fencing_token = $3 AND lease_owner = $4`,
      [run.access.workspaceId, run.task.id, run.lease.fencingToken, run.lease.owner],
    );
    if (decision.usesApproval && approvalRow) {
      await tx.query(
        `UPDATE app.agent_approvals SET status = 'consumed', consumed_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2 AND status = 'approved'`,
        [run.access.workspaceId, approvalRow.id],
      );
      await appendStep(tx, run, { kind: 'approval_used', outcome: 'ok', toolId, argsHash: argsHash(args) });
    }
    // Same task + same action => same key => the module replays instead of repeating the effect.
    const receiptKey = `agent-${run.task.id.slice(0, 8)}-${hash.slice(0, 40)}`;
    try {
      const result: unknown = await withTimeout(
        tool.run(
          { deps: run.env.deps, actor, meta: { idempotencyKey: receiptKey, correlationId: run.task.correlation_id } },
          args,
        ),
        tool.timeoutMs,
      );
      const output = tool.output.safeParse(result);
      if (!output.success) throw new Error('tool output failed its schema');
      const replayed =
        typeof result === 'object' && result !== null && (result as { replayed?: unknown }).replayed === true;
      await appendStep(tx, run, {
        kind: 'tool_call',
        outcome: replayed ? 'replayed' : 'ok',
        toolId,
        argsHash: argsHash(args),
        receiptKey: tool.effect === 'none' ? null : receiptKey,
      });
      if (tool.effect !== 'none') {
        await auditAgent(tx, run, 'agent.tool_executed', 'success', { tool: toolId, receipt: receiptKey });
      }
      return { kind: 'ok', result: output.data, replayed };
    } catch (error) {
      const reason = isDomainError(error) ? error.code : error instanceof TimeoutError ? 'tool_timeout' : 'tool_failed';
      await appendStep(tx, run, {
        kind: 'tool_call',
        outcome: 'failed',
        toolId,
        argsHash: argsHash(args),
        reason: sanitizeCode(reason),
      });
      return { kind: 'failed', reason: sanitizeCode(reason) };
    }
  };

  try {
    return await withWorkspace(run.env.pool, run.access, async (tx, actor) => {
      await lockOwned(tx, run);
      return decideAndRun(tx, actor);
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessDeniedError || (error instanceof DomainError && error.code === 'stale_role')) {
      // The delegator lost access: record the denial without them.
      return inTaskContext(run, async (tx) => {
        await lockOwned(tx, run);
        return decideAndRun(tx, null);
      });
    }
    throw error;
  }
}

function sanitizeCode(code: string): string {
  const clean = code
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 60);
  return /^[a-z]/.test(clean) ? clean : `e_${clean}`.slice(0, 60);
}

class TimeoutError extends Error {}
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new TimeoutError('tool timeout'));
      }, ms);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

// ---- Tier 1: deterministic jobs (no model) -----------------------------------------------------

type JobResult =
  | { status: 'succeeded'; result: unknown }
  | { status: 'denied' | 'failed'; errorCode: string }
  | { status: 'awaiting_approval' };

async function runDeterministic(run: Run, input: z.infer<typeof DeterministicInput>): Promise<JobResult> {
  const call = async (toolId: string, args: unknown) => {
    const outcome = await callTool(run, toolId, args);
    return outcome;
  };
  if (input.job === 'low_stock_followup') {
    const low = await call('inventory.low_stock@1', {});
    if (low.kind !== 'ok') return outcomeToJob(low);
    const items = low.result as { stockItemId: string; sku: string; name: string; onHand: number }[];
    const created: string[] = [];
    for (const item of items) {
      const res = await call('tasks.create@1', {
        title: `Reorder ${item.sku} (${item.name}): ${item.onHand} left`.slice(0, 200),
        priority: item.onHand <= 0 ? 'high' : 'normal',
        subject: { type: 'stock_item', id: item.stockItemId },
      });
      if (res.kind !== 'ok') return outcomeToJob(res);
      created.push((res.result as { taskId: string }).taskId);
    }
    return { status: 'succeeded', result: { lowStockItems: items.length, tasksCreated: created } };
  }
  const res = await call('booking.find_slots@1', input.params);
  if (res.kind !== 'ok') return outcomeToJob(res);
  return { status: 'succeeded', result: { slots: res.result } };
}

function outcomeToJob(outcome: ToolOutcome): JobResult {
  switch (outcome.kind) {
    case 'denied':
      return { status: 'denied', errorCode: outcome.reason };
    case 'awaiting_approval':
      return { status: 'awaiting_approval' };
    case 'invalid':
    case 'failed':
      return { status: 'failed', errorCode: outcome.reason };
    case 'ok':
      return { status: 'succeeded', result: outcome.result };
  }
}

// ---- Tier 2-4: model-driven conversation --------------------------------------------------------

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function runConversation(run: Run, input: z.infer<typeof StoredConversationInput>): Promise<JobResult> {
  const env = run.env;
  const tools = run.profile.allowedTools.map((id) => env.tools.get(id)).filter((t): t is AnyTool => t !== undefined);
  const { timeZone, knowledge } = await withWorkspace(env.pool, run.access, async (tx) => {
    const settings = await loadSettings(tx, run.access.workspaceId).catch(() => null);
    const docs =
      run.profile.memoryPolicy === 'workspace_knowledge'
        ? await retrieveKnowledge(tx, run.access.workspaceId, run.profile.knowledgeAudience, input.message)
        : [];
    return { timeZone: settings?.timeZone ?? 'UTC', knowledge: docs };
  });
  if (knowledge.length > 0) {
    await inTaskContext(run, async (tx) => {
      await lockOwned(tx, run);
      await appendStep(tx, run, { kind: 'retrieval', outcome: 'ok', reason: `docs_${Math.min(knowledge.length, 9)}` });
    });
  }
  const now = env.now?.() ?? new Date();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const weekdayIndex = new Date(`${today}T12:00:00Z`).getUTCDay();
  const system = systemPrompt({
    assistantName: run.profile.name,
    purpose: run.profile.purpose,
    today,
    weekday: WEEKDAYS[weekdayIndex] ?? '',
    timeZone,
    tools,
    knowledge,
  });
  run.messages = [{ role: 'system', content: system }, customerTurn(input.message)];

  const estimated = Math.ceil(system.length / 4) + 600;
  const decision = route(env.models, {
    routeClass: run.profile.routeClass,
    tier: run.profile.tier,
    language: DEFAULT_LANGUAGE,
    needsToolCalling: tools.length > 0,
    allowedScope: env.allowedScope,
    estimatedTokens: estimated,
    allowCandidates: env.allowCandidates,
  });
  if (decision.kind !== 'model') {
    await inTaskContext(run, async (tx) => {
      await lockOwned(tx, run);
      await appendStep(tx, run, {
        kind: 'route',
        outcome: 'failed',
        reason: decision.kind === 'none' ? decision.reason : 'not_a_model_route',
      });
    });
    return { status: 'failed', errorCode: 'no_eligible_model' };
  }
  const models: ModelEntry[] = [decision.primary, ...decision.fallbacks];
  await inTaskContext(run, async (tx) => {
    await lockOwned(tx, run);
    await appendStep(tx, run, { kind: 'route', outcome: 'ok', modelId: decision.primary.id });
  });
  const schema = intentJsonSchema(tools);

  for (let step = 0; step < run.profile.maxSteps; step++) {
    const fresh = await inTaskContext(run, (tx) => lockOwned(tx, run));
    if (fresh.deadline_at.getTime() <= Date.now()) return { status: 'failed', errorCode: 'deadline_exceeded' };
    const remaining = run.profile.maxTokensPerTask - fresh.tokens_used;
    const completion = await env.gateway.complete(models, {
      messages: run.messages,
      jsonSchema: schema,
      maxOutputTokens: env.maxOutputTokens ?? 300,
      remainingTokens: remaining,
      timeoutMs: Math.min(env.modelTimeoutMs ?? 60_000, Math.max(fresh.deadline_at.getTime() - Date.now(), 1)),
    });
    await inTaskContext(run, async (tx) => {
      await lockOwned(tx, run);
      for (const attempt of completion.attempts) {
        const model = env.models.models.find((m) => m.id === attempt.modelId);
        const tokens = attempt.tokensIn + attempt.tokensOut;
        await tx.query(
          `INSERT INTO app.ai_usage_ledger (tenant_id, workspace_id, id, task_id, profile_id, provider, model_id, tokens_in,
             tokens_out, measured, cost_micro_eur, latency_ms, outcome)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            run.tenantId,
            run.access.workspaceId,
            randomUUID(),
            run.task.id,
            run.profile.id,
            attempt.provider,
            attempt.modelId,
            attempt.tokensIn,
            attempt.tokensOut,
            attempt.measured,
            Math.round(((model?.costMicroEurPer1kTokens ?? 0) * tokens) / 1000),
            attempt.latencyMs,
            attempt.outcome,
          ],
        );
        await tx.query(
          `UPDATE app.agent_tasks SET tokens_used = tokens_used + $3 WHERE workspace_id = $1 AND id = $2`,
          [run.access.workspaceId, run.task.id, tokens],
        );
        await appendStep(tx, run, {
          kind: 'model_call',
          outcome: attempt.outcome === 'ok' ? 'ok' : 'failed',
          modelId: attempt.modelId,
          tokensIn: attempt.tokensIn,
          tokensOut: attempt.tokensOut,
          latencyMs: attempt.latencyMs,
          reason: attempt.outcome === 'ok' ? null : attempt.outcome,
        });
      }
    });
    if (!completion.ok) {
      return {
        status: 'failed',
        errorCode: completion.reason === 'budget_exhausted' ? 'token_budget_exhausted' : 'model_unavailable',
      };
    }
    const intent = parseIntent(completion.response.content);
    if (!intent) {
      await inTaskContext(run, async (tx) => {
        await lockOwned(tx, run);
        await appendStep(tx, run, { kind: 'intent', outcome: 'invalid', reason: 'invalid_intent' });
      });
      run.messages.push(
        { role: 'assistant', content: completion.response.content.slice(0, 2000) },
        serverNoticeTurn('invalid_json_intent'),
      );
      continue;
    }
    run.messages.push({ role: 'assistant', content: JSON.stringify(intent) });
    if (intent.action === 'reply') {
      return {
        status: 'succeeded',
        result: { reply: intent.message, model: completion.model.id, stub: completion.response.stub },
      };
    }
    if (intent.action === 'handoff') {
      return {
        status: 'succeeded',
        result: { handoff: intent.reason, model: completion.model.id, stub: completion.response.stub },
      };
    }
    const outcome = await callTool(run, intent.tool, intent.arguments);
    if (outcome.kind === 'ok') run.messages.push(toolResultTurn(intent.tool, outcome.result));
    else if (outcome.kind === 'awaiting_approval') return { status: 'awaiting_approval' };
    else if (outcome.kind === 'denied' && outcome.terminal) return { status: 'denied', errorCode: outcome.reason };
    else run.messages.push(serverNoticeTurn(outcome.reason));
  }
  return { status: 'failed', errorCode: 'step_limit_reached' };
}

// ---- Entry points --------------------------------------------------------------------------------

/** Run a queued task to its next stable state (succeeded, failed, denied or awaiting approval). */
export async function runTask(env: WorkforceEnv, access: Access, taskId: string): Promise<TaskView> {
  const owned = await acquireLease(env, access, taskId);
  const run: Run = {
    env,
    access,
    tenantId: owned.tenantId,
    task: owned.task,
    profile: owned.profile,
    lease: owned.lease,
    messages: [],
  };
  let outcome: JobResult;
  try {
    const approved = await findApprovedAction(run);
    if (approved) {
      // Resume after approval: execute exactly the approved action, nothing re-planned by a model.
      const res = await callTool(run, approved.toolId, approved.arguments);
      outcome =
        res.kind === 'ok'
          ? { status: 'succeeded', result: { executed: approved.toolId, output: res.result } }
          : outcomeToJob(res);
    } else if (owned.task.kind === 'deterministic') {
      outcome = await runDeterministic(run, DeterministicInput.parse(owned.task.input));
    } else {
      outcome = await runConversation(run, StoredConversationInput.parse(owned.task.input));
    }
  } catch (error) {
    if (error instanceof LeaseLostError) return getTask(env, access, taskId);
    outcome = { status: 'failed', errorCode: isDomainError(error) ? sanitizeCode(error.code) : 'internal_error' };
  }
  try {
    if (outcome.status === 'succeeded') await finish(run, 'succeeded', { result: outcome.result });
    else if (outcome.status === 'awaiting_approval') await finish(run, 'awaiting_approval', {});
    else await finish(run, outcome.status, { errorCode: outcome.errorCode });
  } catch (error) {
    if (!(error instanceof LeaseLostError)) throw error;
  }
  return getTask(env, access, taskId);
}

async function findApprovedAction(run: Run): Promise<{ toolId: string; arguments: unknown } | null> {
  return inTaskContext(run, async (tx) => {
    const { rows } = await tx.query<{ tool_id: string; arguments: unknown }>(
      `SELECT tool_id, arguments FROM app.agent_approvals
        WHERE workspace_id = $1 AND task_id = $2 AND status = 'approved' AND expires_at > now()
        ORDER BY requested_at LIMIT 1`,
      [run.access.workspaceId, run.task.id],
    );
    const row = rows[0];
    return row ? { toolId: row.tool_id, arguments: row.arguments } : null;
  });
}

/**
 * Approve or reject a pending action. The approver is a verified member who could perform the
 * action themself (re-checked again when the action runs). Approving re-queues the task; the next
 * `runTask` executes exactly the approved arguments.
 */
export async function decideApproval(
  env: WorkforceEnv,
  access: Access,
  input: { approvalId: string; decision: 'approve' | 'reject' },
): Promise<void> {
  await withWorkspace(env.pool, access, async (tx, actor) => {
    if (actor.kind !== 'member') throw forbidden('support_access_cannot_approve', 'support access cannot approve');
    const { rows } = await tx.query<{ task_id: string; tool_id: string; status: string; expires_at: Date }>(
      `SELECT task_id, tool_id, status, expires_at FROM app.agent_approvals WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [actor.workspaceId, input.approvalId],
    );
    const approval = rows[0];
    if (!approval) throw notFound('approval');
    const { rows: taskRows } = await tx.query<{ initiator_user_id: string }>(
      `SELECT initiator_user_id FROM app.agent_tasks WHERE workspace_id = $1 AND id = $2`,
      [actor.workspaceId, approval.task_id],
    );
    const isAdmin = actor.role === 'owner' || actor.role === 'manager';
    if (taskRows[0]?.initiator_user_id !== actor.userId && !isAdmin) throw notFound('approval');
    const tool = env.tools.get(approval.tool_id);
    if (!tool || !tool.anyPermission.some((p) => hasModulePermission(actor, p))) {
      throw forbidden('approver_lacks_permission', 'you cannot approve an action you could not perform');
    }
    if (approval.status !== 'pending') throw conflict('approval_not_pending', `approval is ${approval.status}`);
    if (approval.expires_at.getTime() <= Date.now()) {
      await tx.query(
        `UPDATE app.agent_approvals SET status = 'expired', version = version + 1 WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, input.approvalId],
      );
      throw conflict('approval_expired', 'the approval request expired');
    }
    const status = input.decision === 'approve' ? 'approved' : 'rejected';
    await tx.query(
      `UPDATE app.agent_approvals SET status = $3, decided_by = $4, decided_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2`,
      [actor.workspaceId, input.approvalId, status, actor.userId],
    );
    await tx.query(
      `UPDATE app.agent_tasks
          SET status = $3, error_code = $4, finished_at = CASE WHEN $3 = 'denied' THEN now() ELSE NULL END,
              updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND status = 'awaiting_approval'`,
      [
        actor.workspaceId,
        approval.task_id,
        status === 'approved' ? 'queued' : 'denied',
        status === 'approved' ? null : 'approval_rejected',
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: `agent.approval_${status}`,
      outcome: 'success',
      targetType: 'agent_approval',
      targetId: input.approvalId,
      correlationId: access.correlationId,
    });
  });
}

/**
 * Cancel a task (initiator, or an owner/manager). Waits for an in-flight tool call (row lock), then
 * revokes execution ownership: the running executor's next write fails with a stale lease.
 */
export async function cancelTask(env: WorkforceEnv, access: Access, taskId: string): Promise<TaskView> {
  return withWorkspace(env.pool, access, async (tx, actor) => {
    const task = await loadTask(tx, actor.workspaceId, taskId, true);
    if (!task) throw notFound('agent_task');
    const admin = actor.kind === 'member' && (actor.role === 'owner' || actor.role === 'manager');
    if (task.initiator_user_id !== actor.userId && !admin) throw notFound('agent_task');
    if (['succeeded', 'failed', 'denied', 'cancelled'].includes(task.status)) {
      throw conflict('task_finished', `task is ${task.status}`);
    }
    const { rows } = await tx.query<TaskRow>(
      `UPDATE app.agent_tasks
          SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, fencing_token = fencing_token + 1,
              finished_at = now(), error_code = 'cancelled', updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 RETURNING ${TASK_COLUMNS}`,
      [actor.workspaceId, taskId],
    );
    await tx.query(
      `UPDATE app.agent_approvals SET status = 'expired', version = version + 1
        WHERE workspace_id = $1 AND task_id = $2 AND status IN ('pending', 'approved')`,
      [actor.workspaceId, taskId],
    );
    return toView(rows[0] as TaskRow);
  });
}

export async function getTask(env: WorkforceEnv, access: Access, taskId: string): Promise<TaskView> {
  return withWorkspace(env.pool, access, async (tx, actor) => {
    const task = await loadTask(tx, actor.workspaceId, taskId, false);
    const admin = actor.kind === 'member' && (actor.role === 'owner' || actor.role === 'manager');
    if (!task || (task.initiator_user_id !== actor.userId && !admin)) throw notFound('agent_task');
    return toView(task);
  });
}

export async function listApprovals(
  env: WorkforceEnv,
  access: Access,
  taskId: string,
): Promise<{ id: string; toolId: string; status: string; arguments: unknown }[]> {
  return withWorkspace(env.pool, access, async (tx, actor) => {
    const task = await loadTask(tx, actor.workspaceId, taskId, false);
    const admin = actor.kind === 'member' && (actor.role === 'owner' || actor.role === 'manager');
    if (!task || (task.initiator_user_id !== actor.userId && !admin)) throw notFound('agent_task');
    const { rows } = await tx.query<{ id: string; tool_id: string; status: string; arguments: unknown }>(
      `SELECT id, tool_id, status, arguments FROM app.agent_approvals WHERE workspace_id = $1 AND task_id = $2 ORDER BY requested_at`,
      [actor.workspaceId, taskId],
    );
    return rows.map((r) => ({ id: r.id, toolId: r.tool_id, status: r.status, arguments: r.arguments }));
  });
}
