import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import type { ToolRegistry } from '@saas/intel-tools';
import { AUTONOMY_LEVELS, POLICY_VERSION_F4 } from '@saas/intel-tools';
import { conflict, forbidden, hasModulePermission, notFound, validation } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { z } from 'zod';

/**
 * Digital workforce registry (spec §11). A profile is a logical identity with configuration; it is
 * not a process and not a model. Only owners and managers change profiles, and only with tools
 * whose permissions they hold themselves, so nobody can create an assistant stronger than they
 * are. No code path lets an agent edit a profile (agents have no member identity at all).
 */
export const ProfileInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    purpose: z.string().trim().min(1).max(500),
    tier: z.number().int().min(1).max(5),
    autonomy: z.enum(AUTONOMY_LEVELS),
    visibility: z.enum(['shared', 'private']),
    allowedTools: z.array(z.string()).max(64),
    routeClass: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
    maxSteps: z.number().int().min(1).max(50).default(6),
    maxToolCalls: z.number().int().min(0).max(20).default(3),
    maxTokensPerTask: z.number().int().min(0).max(200_000).default(4000),
    dailyTokenBudget: z.number().int().min(0).max(10_000_000).default(50_000),
    // RR-2 (D-4): the most of the daily budget one member may use per day, in percent.
    memberDailySharePercent: z.number().int().min(1).max(100).default(25),
    maxConcurrency: z.number().int().min(1).max(8).default(1),
    taskTimeoutMs: z.number().int().min(1000).max(900_000).default(60_000),
    memoryPolicy: z.enum(['task_only', 'workspace_knowledge']).default('task_only'),
    knowledgeAudience: z.enum(['customers', 'staff']).default('customers'),
  })
  .strict();
export type ProfileInput = z.input<typeof ProfileInputSchema>;

export interface AgentProfile {
  id: string;
  name: string;
  purpose: string;
  tier: number;
  autonomy: (typeof AUTONOMY_LEVELS)[number];
  visibility: 'shared' | 'private';
  allowedTools: string[];
  routeClass: string;
  maxSteps: number;
  maxToolCalls: number;
  maxTokensPerTask: number;
  dailyTokenBudget: number;
  memberDailySharePercent: number;
  maxConcurrency: number;
  taskTimeoutMs: number;
  memoryPolicy: 'task_only' | 'workspace_knowledge';
  knowledgeAudience: 'customers' | 'staff';
  status: 'active' | 'paused' | 'quarantined' | 'retired';
  policyVersion: string;
  version: number;
}

export const PROFILE_COLUMNS = `id, name, purpose, tier, autonomy, visibility, allowed_tools, route_class, max_steps,
  max_tool_calls, max_tokens_per_task, daily_token_budget, member_daily_share_percent, max_concurrency, task_timeout_ms,
  memory_policy, knowledge_audience, status, policy_version, version`;

export interface ProfileRow {
  id: string;
  name: string;
  purpose: string;
  tier: number;
  autonomy: AgentProfile['autonomy'];
  visibility: AgentProfile['visibility'];
  allowed_tools: string[];
  route_class: string;
  max_steps: number;
  max_tool_calls: number;
  max_tokens_per_task: number;
  daily_token_budget: number;
  member_daily_share_percent: number;
  max_concurrency: number;
  task_timeout_ms: number;
  memory_policy: AgentProfile['memoryPolicy'];
  knowledge_audience: AgentProfile['knowledgeAudience'];
  status: AgentProfile['status'];
  policy_version: string;
  version: number;
}

export function toProfile(r: ProfileRow): AgentProfile {
  return {
    id: r.id,
    name: r.name,
    purpose: r.purpose,
    tier: r.tier,
    autonomy: r.autonomy,
    visibility: r.visibility,
    allowedTools: r.allowed_tools,
    routeClass: r.route_class,
    maxSteps: r.max_steps,
    maxToolCalls: r.max_tool_calls,
    maxTokensPerTask: r.max_tokens_per_task,
    dailyTokenBudget: r.daily_token_budget,
    memberDailySharePercent: r.member_daily_share_percent,
    maxConcurrency: r.max_concurrency,
    taskTimeoutMs: r.task_timeout_ms,
    memoryPolicy: r.memory_policy,
    knowledgeAudience: r.knowledge_audience,
    status: r.status,
    policyVersion: r.policy_version,
    version: r.version,
  };
}

export async function loadProfile(tx: Tx, workspaceId: string, id: string, lock = false): Promise<AgentProfile | null> {
  const { rows } = await tx.query<ProfileRow>(
    `SELECT ${PROFILE_COLUMNS} FROM app.agent_profiles WHERE workspace_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
    [workspaceId, id],
  );
  return rows[0] ? toProfile(rows[0]) : null;
}

function requireWorkforceAdmin(actor: WorkspaceActor): void {
  if (actor.kind !== 'member' || (actor.role !== 'owner' && actor.role !== 'manager')) {
    throw forbidden('permission_denied', 'only owners and managers manage digital assistants');
  }
}

/**
 * Every allowed tool must exist, and the admin must hold its permission (no escalation). Customer
 * self-service tools (only `*_own` permissions) are the exception: they can never act beyond the
 * delegating customer's own records, so an admin may offer them without holding them.
 */
function checkTools(actor: WorkspaceActor, registry: ToolRegistry, tools: readonly string[]): void {
  if (new Set(tools).size !== tools.length) throw validation('duplicate_tool', 'a tool is listed twice');
  for (const id of tools) {
    const tool = registry.get(id);
    if (!tool) throw validation('unknown_tool', `unknown tool ${id}`);
    const selfService = tool.anyPermission.every((p) => p.endsWith('_own'));
    if (!selfService && !tool.anyPermission.some((p) => hasModulePermission(actor, p))) {
      throw forbidden('tool_beyond_own_permissions', `you cannot grant ${id}: you lack its permission`);
    }
  }
}

function checkAxes(input: { tier: number; autonomy: string }, registry: ToolRegistry, tools: readonly string[]): void {
  if (input.autonomy === 'sandbox_engineering' && input.tier !== 5) {
    throw validation('invalid_autonomy', 'sandbox engineering is a Tier 5 mode');
  }
  if (input.tier === 5 && !['read_only', 'draft', 'sandbox_engineering'].includes(input.autonomy)) {
    throw validation('invalid_autonomy', 'Tier 5 assistants never execute business actions');
  }
  if (input.tier === 5 && tools.some((t) => registry.get(t)?.effect !== 'none')) {
    throw validation('invalid_tools', 'Tier 5 assistants get read tools only');
  }
}

export async function createProfile(
  pool: Pool,
  registry: ToolRegistry,
  access: { userId: string; workspaceId: string; correlationId: string },
  raw: ProfileInput,
): Promise<AgentProfile> {
  const parsed = ProfileInputSchema.safeParse(raw);
  if (!parsed.success) throw validation('invalid_profile', parsed.error.issues[0]?.message ?? 'invalid profile');
  const input = parsed.data;
  return withWorkspace(pool, access, async (tx, actor) => {
    requireWorkforceAdmin(actor);
    checkTools(actor, registry, input.allowedTools);
    checkAxes(input, registry, input.allowedTools);
    const id = randomUUID();
    try {
      await tx.query(
        `INSERT INTO app.agent_profiles (tenant_id, workspace_id, id, name, purpose, tier, autonomy, visibility,
           allowed_tools, route_class, max_steps, max_tool_calls, max_tokens_per_task, daily_token_budget,
           member_daily_share_percent, max_concurrency, task_timeout_ms, memory_policy, knowledge_audience, status,
           policy_version, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'active',$20,$21)`,
        [
          actor.tenantId,
          actor.workspaceId,
          id,
          input.name,
          input.purpose,
          input.tier,
          input.autonomy,
          input.visibility,
          input.allowedTools,
          input.routeClass,
          input.maxSteps,
          input.maxToolCalls,
          input.maxTokensPerTask,
          input.dailyTokenBudget,
          input.memberDailySharePercent,
          input.maxConcurrency,
          input.taskTimeoutMs,
          input.memoryPolicy,
          input.knowledgeAudience,
          POLICY_VERSION_F4,
          actor.userId,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw conflict('name_taken', 'an assistant with this name exists');
      throw error;
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'agent_profile.created',
      outcome: 'success',
      targetType: 'agent_profile',
      targetId: id,
      correlationId: access.correlationId,
      metadata: { tier: input.tier, autonomy: input.autonomy, tools: input.allowedTools.length },
    });
    const profile = await loadProfile(tx, actor.workspaceId, id);
    if (!profile) throw notFound('agent_profile');
    return profile;
  });
}

/** Pause, quarantine, retire or re-activate. Takes effect on the next guard check of any task. */
export async function setProfileStatus(
  pool: Pool,
  access: { userId: string; workspaceId: string; correlationId: string },
  input: { profileId: string; status: AgentProfile['status']; expectedVersion: number },
): Promise<AgentProfile> {
  return withWorkspace(pool, access, async (tx, actor) => {
    requireWorkforceAdmin(actor);
    // Independent release: whoever triggered a health quarantine cannot put the assistant back to work.
    const held = await tx.query<{ health_quarantined_by: string | null }>(
      `SELECT health_quarantined_by FROM app.agent_profiles WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [actor.workspaceId, input.profileId],
    );
    if (input.status === 'active' && held.rows[0]?.health_quarantined_by === actor.userId) {
      throw forbidden(
        'independent_release_required',
        'a different owner or manager must release an assistant you quarantined after a health check',
      );
    }
    const { rowCount } = await tx.query(
      `UPDATE app.agent_profiles SET status = $3, version = version + 1, updated_at = now(),
         health_quarantined_by = CASE WHEN $3 = 'quarantined' THEN health_quarantined_by ELSE NULL END
        WHERE workspace_id = $1 AND id = $2 AND version = $4 AND status <> 'retired'`,
      [actor.workspaceId, input.profileId, input.status, input.expectedVersion],
    );
    if (rowCount !== 1) throw conflict('stale_profile', 'the assistant changed or does not exist; reload');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'agent_profile.status_changed',
      outcome: 'success',
      targetType: 'agent_profile',
      targetId: input.profileId,
      correlationId: access.correlationId,
      metadata: { status: input.status },
    });
    const profile = await loadProfile(tx, actor.workspaceId, input.profileId);
    if (!profile) throw notFound('agent_profile');
    return profile;
  });
}

/** Private assistants: allow one member. Audited (review F-6). */
export async function allowProfileUser(
  pool: Pool,
  access: { userId: string; workspaceId: string; correlationId: string },
  input: { profileId: string; memberUserId: string },
): Promise<void> {
  await withWorkspace(pool, access, async (tx, actor) => {
    requireWorkforceAdmin(actor);
    const profile = await loadProfile(tx, actor.workspaceId, input.profileId);
    if (!profile) throw notFound('agent_profile');
    await tx.query(
      `INSERT INTO app.agent_profile_users (tenant_id, workspace_id, profile_id, user_id, granted_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, profile_id, user_id) DO UPDATE SET revoked_at = NULL`,
      [actor.tenantId, actor.workspaceId, input.profileId, input.memberUserId, actor.userId],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'agent_profile.user_allowed',
      outcome: 'success',
      targetType: 'agent_profile',
      targetId: input.profileId,
      correlationId: access.correlationId,
      metadata: { member: input.memberUserId },
    });
  });
}

/** Private assistants: take one member off the allowlist. Effective at the member's next guard check. */
export async function revokeProfileUser(
  pool: Pool,
  access: { userId: string; workspaceId: string; correlationId: string },
  input: { profileId: string; memberUserId: string },
): Promise<void> {
  await withWorkspace(pool, access, async (tx, actor) => {
    requireWorkforceAdmin(actor);
    const { rowCount } = await tx.query(
      `UPDATE app.agent_profile_users SET revoked_at = now()
        WHERE workspace_id = $1 AND profile_id = $2 AND user_id = $3 AND revoked_at IS NULL`,
      [actor.workspaceId, input.profileId, input.memberUserId],
    );
    if (rowCount !== 1) throw notFound('agent_profile_user');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'agent_profile.user_revoked',
      outcome: 'success',
      targetType: 'agent_profile',
      targetId: input.profileId,
      correlationId: access.correlationId,
      metadata: { member: input.memberUserId },
    });
  });
}

/** One assistant in a member's list; `config` (tools, limits, budgets) only for owners and managers. */
export interface ListedProfile {
  id: string;
  name: string;
  purpose: string;
  tier: number;
  visibility: AgentProfile['visibility'];
  status: AgentProfile['status'];
  config: AgentProfile | null;
}

/**
 * The assistants a member may use (review F-7): shared ones, and private ones that list them. Owners
 * and managers see every assistant with its full configuration; others see no tools or budgets.
 */
export async function listProfiles(
  pool: Pool,
  access: { userId: string; workspaceId: string; correlationId: string },
): Promise<ListedProfile[]> {
  return withWorkspace(pool, access, async (tx, actor) => {
    if (actor.kind !== 'member') throw forbidden('permission_denied', 'members only');
    const admin = actor.role === 'owner' || actor.role === 'manager';
    const { rows } = await tx.query<ProfileRow>(
      `SELECT ${PROFILE_COLUMNS} FROM app.agent_profiles p
        WHERE p.workspace_id = $1
          AND ($2 OR p.visibility = 'shared'
               OR EXISTS (SELECT 1 FROM app.agent_profile_users u
                           WHERE u.workspace_id = p.workspace_id AND u.profile_id = p.id
                             AND u.user_id = $3 AND u.revoked_at IS NULL))
        ORDER BY tier, name`,
      [actor.workspaceId, admin, actor.userId],
    );
    return rows.map((row) => {
      const profile = toProfile(row);
      return {
        id: profile.id,
        name: profile.name,
        purpose: profile.purpose,
        tier: profile.tier,
        visibility: profile.visibility,
        status: profile.status,
        config: admin ? profile : null,
      };
    });
  });
}
