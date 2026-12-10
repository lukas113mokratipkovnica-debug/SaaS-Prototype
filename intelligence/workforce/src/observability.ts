import type { ModelGateway, ModelRegistry, ModelProvider } from '@saas/intel-gateway';
import { forbidden } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import type { Access, WorkforceEnv } from './runtime.js';

/**
 * Read models for the tenant assistant panel and the intelligence view (Phase 04 §5). Every number
 * comes from a query over recorded rows; nothing is synthetic. Model availability is a live health
 * probe of the configured engine, reported separately from "configured in the registry".
 */
export interface ModelAvailability {
  modelId: string;
  status: string;
  configured: boolean;
  provider: string | null;
  stub: boolean;
  reachable: boolean | null;
  circuit: 'closed' | 'open';
}

export async function modelAvailability(registry: ModelRegistry, gateway: ModelGateway): Promise<ModelAvailability[]> {
  const out: ModelAvailability[] = [];
  for (const model of registry.models) {
    const provider: ModelProvider | undefined = gateway.providerFor(model);
    out.push({
      modelId: model.id,
      status: model.status,
      configured: provider !== undefined,
      provider: provider?.name ?? null,
      stub: provider?.stub ?? false,
      // Blocked models are never probed; unconfigured ones cannot be.
      reachable: provider && model.status !== 'blocked' ? await provider.health(model.id) : null,
      circuit: gateway.circuitState(model.id),
    });
  }
  return out;
}

export interface WorkforceDashboard {
  profiles: {
    id: string;
    name: string;
    tier: number;
    autonomy: string;
    status: string;
    running: number;
    queued: number;
    awaitingApproval: number;
  }[];
  tasksLast24h: Record<string, number>;
  usageToday: {
    profileId: string;
    tokens: number;
    measuredTokens: number;
    estimatedTokens: number;
    calls: number;
    errors: number;
    p95LatencyMs: number | null;
    budget: number;
  }[];
  recentDenials: { at: string; toolId: string | null; reason: string | null }[];
  budgetWarnings: { profileId: string; usedPercent: number }[];
}

/** Workspace dashboard for owners and managers. */
export async function workforceDashboard(env: WorkforceEnv, access: Access): Promise<WorkforceDashboard> {
  return withWorkspace(env.pool, access, async (tx, actor) => {
    if (actor.kind !== 'member' || (actor.role !== 'owner' && actor.role !== 'manager')) {
      throw forbidden('permission_denied', 'only owners and managers see the workforce dashboard');
    }
    const ws = actor.workspaceId;
    const profiles = await tx.query<{
      id: string;
      name: string;
      tier: number;
      autonomy: string;
      status: string;
      running: string;
      queued: string;
      awaiting: string;
    }>(
      `SELECT p.id, p.name, p.tier, p.autonomy, p.status,
              count(t.id) FILTER (WHERE t.status = 'running') AS running,
              count(t.id) FILTER (WHERE t.status = 'queued') AS queued,
              count(t.id) FILTER (WHERE t.status = 'awaiting_approval') AS awaiting
         FROM app.agent_profiles p
         LEFT JOIN app.agent_tasks t ON t.workspace_id = p.workspace_id AND t.profile_id = p.id
        WHERE p.workspace_id = $1
        GROUP BY p.id, p.name, p.tier, p.autonomy, p.status
        ORDER BY p.tier, p.name`,
      [ws],
    );
    const tasks = await tx.query<{ status: string; n: string }>(
      `SELECT status, count(*) AS n FROM app.agent_tasks
        WHERE workspace_id = $1 AND created_at > now() - interval '24 hours' GROUP BY status`,
      [ws],
    );
    const usage = await tx.query<{
      profile_id: string;
      tokens: string;
      measured: string;
      estimated: string;
      calls: string;
      errors: string;
      p95: number | null;
      budget: number;
    }>(
      `SELECT u.profile_id, sum(u.tokens_in + u.tokens_out) AS tokens,
              coalesce(sum(u.tokens_in + u.tokens_out) FILTER (WHERE u.measured), 0) AS measured,
              coalesce(sum(u.tokens_in + u.tokens_out) FILTER (WHERE NOT u.measured), 0) AS estimated,
              count(*) AS calls, count(*) FILTER (WHERE u.outcome <> 'ok') AS errors,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY u.latency_ms) FILTER (WHERE u.outcome = 'ok') AS p95,
              max(p.daily_token_budget) AS budget
         FROM app.ai_usage_ledger u
         JOIN app.agent_profiles p ON p.workspace_id = u.workspace_id AND p.id = u.profile_id
        WHERE u.workspace_id = $1 AND u.occurred_at >= date_trunc('day', now(), 'UTC')
        GROUP BY u.profile_id`,
      [ws],
    );
    const denials = await tx.query<{ created_at: Date; tool_id: string | null; reason: string | null }>(
      `SELECT created_at, tool_id, reason FROM app.agent_task_steps
        WHERE workspace_id = $1 AND outcome IN ('denied', 'invalid') ORDER BY created_at DESC LIMIT 20`,
      [ws],
    );
    const usageToday = usage.rows.map((r) => ({
      profileId: r.profile_id,
      tokens: Number(r.tokens),
      measuredTokens: Number(r.measured),
      estimatedTokens: Number(r.estimated),
      calls: Number(r.calls),
      errors: Number(r.errors),
      p95LatencyMs: r.p95 === null ? null : Math.round(r.p95),
      budget: r.budget,
    }));
    return {
      profiles: profiles.rows.map((r) => ({
        id: r.id,
        name: r.name,
        tier: r.tier,
        autonomy: r.autonomy,
        status: r.status,
        running: Number(r.running),
        queued: Number(r.queued),
        awaitingApproval: Number(r.awaiting),
      })),
      tasksLast24h: Object.fromEntries(tasks.rows.map((r) => [r.status, Number(r.n)])),
      usageToday,
      recentDenials: denials.rows.map((r) => ({ at: r.created_at.toISOString(), toolId: r.tool_id, reason: r.reason })),
      budgetWarnings: usageToday
        .filter((u) => u.budget > 0 && u.tokens / u.budget >= 0.8)
        .map((u) => ({ profileId: u.profileId, usedPercent: Math.round((100 * u.tokens) / u.budget) })),
    };
  });
}
