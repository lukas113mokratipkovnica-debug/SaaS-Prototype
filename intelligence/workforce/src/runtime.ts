import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import { isWorkspaceRole } from '@saas/authorization';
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
import { withWorkspace, WorkspaceAccessDeniedError } from '@saas/tenancy';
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
import type { MessageLogEntry } from './message-log.js';
import { appendMessageLog, nextMessageLogSeq } from './message-log.js';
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
  /** Per-initiator limits on one assistant (review F-2); server configuration, never request input. */
  maxOpenTasksPerInitiator?: number;
  maxDailyTasksPerInitiator?: number;
  now?: () => Date;
}

/**
 * One member cannot drain or block a shared assistant (review F-2): at most this many of their
 * tasks may be open (queued, running or awaiting approval) on one assistant, and at most this many
 * may start per day. The per-assistant concurrency and token budgets still apply on top.
 */
export const DEFAULT_MAX_OPEN_TASKS_PER_INITIATOR = 3;
export const DEFAULT_MAX_DAILY_TASKS_PER_INITIATOR = 100;

/**
 * Roles that may read staff-audience knowledge (review F-1). Deny by default: a customer, a support
 * session or any role not listed reads customer-facing documents only, whatever the profile says.
 */
const STAFF_KNOWLEDGE_ROLES: ReadonlySet<string> = new Set([
  'owner',
  'manager',
  'shift_lead',
  'operator',
  'service_agent',
]);

/** The audience the delegating member may read now: staff only for a live staff role. */
export function effectiveKnowledgeAudience(
  profileAudience: 'customers' | 'staff',
  actor: WorkspaceActor,
): 'customers' | 'staff' {
  return profileAudience === 'staff' && actor.kind === 'member' && STAFF_KNOWLEDGE_ROLES.has(actor.role)
    ? 'staff'
    : 'customers';
}

/** agent_tasks.result holds at most 8192 bytes of jsonb text (schema CHECK). */
const MAX_RESULT_BYTES = 8192;
/** agent_task_steps.seq is at most 200 (schema CHECK); the last two are kept for the final record. */
const MAX_WORK_STEPS = 198;

/**
 * The result as JSON if it fits the result column, else null (review F-5). jsonb's text form adds
 * a space after every `:` and `,`, so the bound counts those on top of the compact JSON bytes.
 */
export function boundedResultJson(result: unknown): { fits: true; json: string | null } | { fits: false } {
  if (result === undefined) return { fits: true, json: null };
  const json = JSON.stringify(result);
  const separators = (json.match(/[:,]/g) ?? []).length;
  return Buffer.byteLength(json, 'utf8') + separators <= MAX_RESULT_BYTES ? { fits: true, json } : { fits: false };
}

export class StepLimitError extends Error {
  constructor() {
    super('the task used every step the schema allows');
    this.name = 'StepLimitError';
  }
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
    const inputJson = JSON.stringify(parsed.data);
    // One initiator's submissions to one assistant run one at a time, so the dedup lookup and the
    // limits below cannot be passed by concurrent requests.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `agent-submit:${actor.workspaceId}:${profile.id}:${actor.userId}`,
    ]);
    const prior = await tx.query<TaskRow & { same_request: boolean }>(
      `SELECT ${TASK_COLUMNS}, (kind = $5 AND input = $6::jsonb) AS same_request FROM app.agent_tasks
        WHERE workspace_id = $1 AND profile_id = $2 AND initiator_user_id = $3 AND dedup_key = $4`,
      [actor.workspaceId, profile.id, actor.userId, submit.dedupKey, submit.kind, inputJson],
    );
    const priorRow = prior.rows[0];
    if (priorRow) {
      // A repeated key must repeat the request; a different input is a client error (review F-9).
      if (!priorRow.same_request) throw conflict('dedup_key_reused', 'this dedupKey was used for another request');
      return { task: toView(priorRow), deduplicated: true };
    }
    const { rows: counts } = await tx.query<{ open: number; today: number }>(
      `SELECT count(*) FILTER (WHERE status IN ('queued', 'running', 'awaiting_approval'))::int AS open,
              count(*) FILTER (WHERE created_at >= date_trunc('day', now(), 'UTC'))::int AS today
         FROM app.agent_tasks WHERE workspace_id = $1 AND profile_id = $2 AND initiator_user_id = $3`,
      [actor.workspaceId, profile.id, actor.userId],
    );
    const maxOpen = env.maxOpenTasksPerInitiator ?? DEFAULT_MAX_OPEN_TASKS_PER_INITIATOR;
    const maxDaily = env.maxDailyTasksPerInitiator ?? DEFAULT_MAX_DAILY_TASKS_PER_INITIATOR;
    if ((counts[0]?.open ?? 0) >= maxOpen) {
      throw conflict('too_many_open_tasks', 'finish or cancel an earlier task with this assistant first');
    }
    if ((counts[0]?.today ?? 0) >= maxDaily) {
      throw conflict('daily_task_limit', 'you started the most tasks allowed with this assistant today');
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
        inputJson,
        profile.taskTimeoutMs,
        `agent-task:${id}`,
      ],
    );
    if (rows[0]) return { task: toView(rows[0]), deduplicated: false };
    // Unreachable while the advisory lock serializes this initiator's submissions.
    throw conflict('dedup_race', 'retry');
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
  /** How many of `messages` are already in the AI message log (FI-0067). */
  logged?: number;
  /** Next sequence number in the task's message log; loaded on first use. */
  logSeq?: number;
}

type BudgetRefusal = 'daily_budget_exhausted' | 'member_daily_budget_exhausted';

/**
 * Tokens left today (UTC) on this assistant, in total and for one member (RR-2): a member may use
 * at most `memberDailySharePercent` of the daily budget, rounded up so a positive budget always
 * leaves one token. `running` and `memberRunning` count tasks holding a live lease, so a model call
 * can take only its slice of what is left while other tasks are in flight.
 */
async function budgetLeft(
  tx: Tx,
  workspaceId: string,
  profile: AgentProfile,
  memberUserId: string,
): Promise<{ daily: number; member: number; running: number; memberRunning: number }> {
  const { rows } = await tx.query<{
    tokens: string | null;
    mine: string | null;
    running: string;
    mine_running: string;
  }>(
    `WITH used AS (
       SELECT sum(l.tokens_in + l.tokens_out) AS tokens,
              sum(l.tokens_in + l.tokens_out) FILTER (WHERE t.initiator_user_id = $3) AS mine
         FROM app.ai_usage_ledger l
         JOIN app.agent_tasks t ON t.workspace_id = l.workspace_id AND t.id = l.task_id
        WHERE l.workspace_id = $1 AND l.profile_id = $2 AND l.occurred_at >= date_trunc('day', now(), 'UTC')
     ), live AS (
       SELECT count(*) AS running, count(*) FILTER (WHERE initiator_user_id = $3) AS mine_running
         FROM app.agent_tasks
        WHERE workspace_id = $1 AND profile_id = $2 AND status = 'running' AND lease_expires_at > now()
     )
     SELECT used.tokens, used.mine, live.running, live.mine_running FROM used, live`,
    [workspaceId, profile.id, memberUserId],
  );
  const row = rows[0];
  const memberBudget = Math.ceil((profile.dailyTokenBudget * profile.memberDailySharePercent) / 100);
  return {
    daily: profile.dailyTokenBudget - Number(row?.tokens ?? 0),
    member: memberBudget - Number(row?.mine ?? 0),
    running: Number(row?.running ?? 0),
    memberRunning: Number(row?.mine_running ?? 0),
  };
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
    // The cheap early refusal; each model call is bounded again by what is left (runConversation).
    // A resume after approval runs the approved tool without a model call, so it is not refused.
    const left = await budgetLeft(tx, actor.workspaceId, profile, actor.userId);
    const { rows: approved } = await tx.query(
      `SELECT 1 FROM app.agent_approvals
        WHERE workspace_id = $1 AND task_id = $2 AND status = 'approved' AND expires_at > now() LIMIT 1`,
      [actor.workspaceId, taskId],
    );
    const exhausted: BudgetRefusal | null =
      profile.routeClass === 'deterministic' || approved.length > 0
        ? null
        : left.daily <= 0
          ? 'daily_budget_exhausted'
          : left.member <= 0
            ? 'member_daily_budget_exhausted'
            : null;
    if (exhausted) {
      // Commit the refusal, then report it (throwing here would roll the status back).
      await tx.query(
        `UPDATE app.agent_tasks SET status = 'failed', error_code = $3, finished_at = now(),
                updated_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, taskId, exhausted],
      );
      return exhausted;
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
  if (owned === 'daily_budget_exhausted') throw conflict(owned, 'this assistant used its daily budget');
  if (owned === 'member_daily_budget_exhausted') {
    throw conflict(owned, "you used your share of this assistant's daily budget");
  }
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

async function appendStep(tx: Tx, run: Run, step: StepRecord, final = false): Promise<number> {
  if (!final) {
    const { rows: last } = await tx.query<{ seq: number | null }>(
      `SELECT max(seq) AS seq FROM app.agent_task_steps WHERE workspace_id = $1 AND task_id = $2`,
      [run.access.workspaceId, run.task.id],
    );
    // Stop before the schema's step bound, keeping room for the final record (review F-5).
    if ((last[0]?.seq ?? 0) >= MAX_WORK_STEPS) throw new StepLimitError();
  }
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
  try {
    await finishOnce(run, status, outcome);
  } catch (error) {
    if ((error as { code?: string }).code !== '23514') throw error;
    // A schema bound still refused the final write: record a minimal failure without a step, so
    // the task never stays running until its lease expires (review F-5).
    await inTaskContext(run, async (tx) => {
      await lockOwned(tx, run);
      await tx.query(
        `UPDATE app.agent_tasks
            SET status = 'failed', result = NULL, error_code = 'finish_failed', lease_owner = NULL,
                lease_expires_at = NULL, finished_at = now(), updated_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2`,
        [run.access.workspaceId, run.task.id],
      );
    });
  }
}

async function finishOnce(
  run: Run,
  requestedStatus: 'succeeded' | 'failed' | 'denied' | 'awaiting_approval',
  requestedOutcome: { result?: unknown; errorCode?: string },
): Promise<void> {
  // A result that does not fit its column fails the task with a code instead of failing the write
  // and leaving the task running until its lease expires (review F-5).
  const bounded = boundedResultJson(requestedOutcome.result);
  const status = bounded.fits ? requestedStatus : 'failed';
  const outcome = bounded.fits ? requestedOutcome : { errorCode: 'result_too_large' };
  const resultJson = bounded.fits ? bounded.json : null;
  await inTaskContext(run, async (tx) => {
    await lockOwned(tx, run);
    await appendStep(
      tx,
      run,
      {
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
      },
      true,
    );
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
        resultJson,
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
  // Authority denials end the task at the first one (review F-10): retrying cannot succeed, and a
  // model probing permissions, allowlists, entitlements or scope gets no second attempt.
  'support_access_cannot_delegate',
  'not_on_private_allowlist',
  'delegator_lacks_permission',
  'module_not_enabled',
  'tier_or_mode_forbids_effects',
  'read_only_autonomy',
  'external_effects_not_enabled',
  'monetary_limit_exceeded',
  'approver_not_a_member',
  'approver_not_entitled',
  'approver_lacks_permission',
]);

export type ToolOutcome =
  | { kind: 'ok'; result: unknown; replayed: boolean }
  | { kind: 'denied'; reason: string; terminal: boolean }
  | { kind: 'invalid'; reason: string }
  | { kind: 'failed'; reason: string; terminal?: boolean }
  | { kind: 'awaiting_approval'; approvalId: string };

async function auditAgent(
  tx: Tx,
  run: Run,
  action: string,
  outcome: 'success' | 'denied' | 'failure',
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
      const approver = approvalRow.decided_by ? await loadApprover(tx, run, approvalRow.decided_by) : null;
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
        await auditAgent(tx, run, 'agent.approval_requested', 'success', { tool: toolId, approval: approvalId });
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
      if (error instanceof StepLimitError) throw error;
      // A domain error means the module refused and rolled back: the outcome is known. Anything else
      // from an effecting tool (a timeout, a crash, an output that fails its schema) leaves it
      // unknown: the module's own transaction may still commit. The task stops there for a human to
      // reconcile; the model never gets to retry with other arguments (review F-4).
      const unknown = tool.effect !== 'none' && !isDomainError(error);
      const reason = isDomainError(error)
        ? error.code
        : unknown
          ? 'tool_outcome_unknown'
          : error instanceof TimeoutError
            ? 'tool_timeout'
            : 'tool_failed';
      await appendStep(tx, run, {
        kind: 'tool_call',
        outcome: 'failed',
        toolId,
        argsHash: argsHash(args),
        reason: sanitizeCode(reason),
        receiptKey: unknown ? receiptKey : null,
      });
      if (unknown) {
        await auditAgent(tx, run, 'agent.tool_outcome_unknown', 'failure', { tool: toolId, receipt: receiptKey });
      }
      return { kind: 'failed', reason: sanitizeCode(reason), terminal: unknown };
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

/**
 * The approver as a workspace member now (review F-3): an active user with an active membership and
 * an unrevoked role in this workspace, in an active workspace and tenant. It runs in the
 * delegator's transaction, so it reads by membership instead of `resolveActor`, which needs the
 * approver's own user context; RLS still limits every row to this workspace.
 */
async function loadApprover(tx: Tx, run: Run, userId: string): Promise<WorkspaceActor | null> {
  const { rows } = await tx.query<{ role_key: string }>(
    `SELECT rb.role_key
       FROM app.memberships m
       JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id AND rb.revoked_at IS NULL
       JOIN app.users u ON u.id = m.user_id AND u.status = 'active'
       JOIN app.workspaces w ON w.id = m.workspace_id AND w.status = 'active'
       JOIN app.tenants t ON t.id = w.tenant_id AND t.status = 'active'
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'`,
    [run.access.workspaceId, userId],
  );
  const role = rows[0]?.role_key;
  if (rows.length !== 1 || !isWorkspaceRole(role)) return null;
  return { kind: 'member', userId, tenantId: run.tenantId, workspaceId: run.access.workspaceId, role };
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

/**
 * Log the messages sent to the model since the last call and, when it answered, its raw answer
 * (FI-0067). Runs inside the transaction that records the call's usage.
 */
async function logModelTurn(tx: Tx, run: Run, answer: { content: string; modelId: string } | null): Promise<void> {
  run.logSeq ??= await nextMessageLogSeq(tx, run.access.workspaceId, run.task.id);
  const entries: MessageLogEntry[] = run.messages
    .slice(run.logged ?? 0)
    .map((m) => ({ role: m.role, content: m.content, modelId: null }));
  if (answer) entries.push({ role: 'assistant', content: answer.content, modelId: answer.modelId });
  run.logSeq = await appendMessageLog(
    tx,
    { tenantId: run.tenantId, workspaceId: run.access.workspaceId, taskId: run.task.id, profileId: run.profile.id },
    entries,
    run.logSeq,
  );
  run.logged = run.messages.length;
}

async function runConversation(run: Run, input: z.infer<typeof StoredConversationInput>): Promise<JobResult> {
  const env = run.env;
  const tools = run.profile.allowedTools.map((id) => env.tools.get(id)).filter((t): t is AnyTool => t !== undefined);
  const { timeZone, knowledge } = await withWorkspace(env.pool, run.access, async (tx, actor) => {
    const settings = await loadSettings(tx, run.access.workspaceId).catch(() => null);
    // The delegator's live role caps the audience: a customer never reads staff documents through a
    // staff-audience assistant (review F-1).
    const audience = effectiveKnowledgeAudience(run.profile.knowledgeAudience, actor);
    const docs =
      run.profile.memoryPolicy === 'workspace_knowledge'
        ? await retrieveKnowledge(tx, run.access.workspaceId, audience, input.message)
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
    const { fresh, left } = await inTaskContext(run, async (tx) => {
      const task = await lockOwned(tx, run);
      return { fresh: task, left: await budgetLeft(tx, run.access.workspaceId, run.profile, task.initiator_user_id) };
    });
    if (fresh.deadline_at.getTime() <= Date.now()) return { status: 'failed', errorCode: 'deadline_exceeded' };
    // RR-2: the call may use the least of what is left for this task, for the assistant today and
    // for this member today, the last two split across the tasks running now (this one included).
    const limits: [string, number][] = [
      ['daily_budget_exhausted', Math.floor(left.daily / Math.max(left.running, 1))],
      ['member_daily_budget_exhausted', Math.floor(left.member / Math.max(left.memberRunning, 1))],
      ['token_budget_exhausted', run.profile.maxTokensPerTask - fresh.tokens_used],
    ];
    const [binding, remaining] = limits.reduce((least, next) => (next[1] < least[1] ? next : least));
    const completion = await env.gateway.complete(models, {
      messages: run.messages,
      jsonSchema: schema,
      maxOutputTokens: env.maxOutputTokens ?? 300,
      remainingTokens: remaining,
      timeoutMs: Math.min(env.modelTimeoutMs ?? 60_000, Math.max(fresh.deadline_at.getTime() - Date.now(), 1)),
    });
    // Spent tokens are recorded even when this run lost the task meanwhile (cancelled or taken over),
    // so they still count against the budgets (RR2-B); only the task's own state needs the lease.
    const owns = await inTaskContext(run, async (tx) => {
      let owned = true;
      try {
        await lockOwned(tx, run);
      } catch (error) {
        if (!(error instanceof LeaseLostError)) throw error;
        owned = false;
      }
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
        if (!owned) continue;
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
      // The messages were sent to the model, so they are logged even when the lease was lost.
      await logModelTurn(
        tx,
        run,
        completion.ok ? { content: completion.response.content, modelId: completion.model.id } : null,
      );
      return owned;
    });
    if (!owns) throw new LeaseLostError();
    if (!completion.ok) {
      return {
        status: 'failed',
        errorCode: completion.reason === 'budget_exhausted' ? binding : 'model_unavailable',
      };
    }
    const intent = parseIntent(completion.response.content);
    if (!intent) {
      await inTaskContext(run, async (tx) => {
        await lockOwned(tx, run);
        await appendStep(tx, run, { kind: 'intent', outcome: 'invalid', reason: 'invalid_intent' });
      });
      // The raw answer is already logged; only the server notice is new to the log.
      run.messages.push({ role: 'assistant', content: completion.response.content.slice(0, 2000) });
      run.logged = run.messages.length;
      run.messages.push(serverNoticeTurn('invalid_json_intent'));
      continue;
    }
    run.messages.push({ role: 'assistant', content: JSON.stringify(intent) });
    run.logged = run.messages.length; // the raw answer it came from is logged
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
    else if (outcome.kind === 'failed' && outcome.terminal) return { status: 'failed', errorCode: outcome.reason };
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
    logged: 0,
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
    outcome =
      error instanceof StepLimitError
        ? { status: 'failed', errorCode: 'step_limit_reached' }
        : { status: 'failed', errorCode: isDomainError(error) ? sanitizeCode(error.code) : 'internal_error' };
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
    // Audited, so an admin cancelling someone else's task leaves a record (review F-6).
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'agent.task_cancelled',
      outcome: 'success',
      targetType: 'agent_task',
      targetId: taskId,
      correlationId: access.correlationId,
      metadata: { byInitiator: task.initiator_user_id === actor.userId, previousStatus: task.status },
    });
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
