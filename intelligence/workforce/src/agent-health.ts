import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import { conflict, forbidden, notFound, validation } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { loadProfile } from './profiles.js';
import type { AgentProfile } from './profiles.js';

/**
 * Agent health and quarantine (F5, Phase 05). Health is judged only from facts the server already
 * holds: how the assistant's recent finished tasks ended. A `denied` task means the Policy Guard
 * refused what the assistant tried, so repeated denials are the signal of a hostile or confused
 * model. The verdict is deterministic and never comes from model output.
 *
 * Containment reuses the existing profile status: a quarantined profile is refused at the next
 * guard check (`profile_not_active`). Release stays a deliberate human act (`setProfileStatus`).
 */
export interface AgentHealthSample {
  total: number;
  succeeded: number;
  failed: number;
  denied: number;
}

export interface AgentHealthThresholds {
  /** Finished tasks needed before any verdict other than insufficient_data. */
  minTasks: number;
  degradedFailureRate: number;
  degradedDenialRate: number;
  quarantineFailureRate: number;
  quarantineDenialRate: number;
  /** Absolute denial count that quarantines regardless of the rate. */
  quarantineDenials: number;
}

export const DEFAULT_AGENT_HEALTH_THRESHOLDS: AgentHealthThresholds = {
  minTasks: 5,
  degradedFailureRate: 0.4,
  degradedDenialRate: 0.2,
  quarantineFailureRate: 0.8,
  quarantineDenialRate: 0.5,
  quarantineDenials: 10,
};

export type AgentHealthVerdict = 'insufficient_data' | 'healthy' | 'degraded' | 'quarantine_recommended';
export type AgentHealthReason = 'too_few_tasks' | 'failure_rate' | 'denial_rate' | 'denial_count';

export interface AgentHealthAssessment {
  verdict: AgentHealthVerdict;
  reasons: AgentHealthReason[];
}

function validThresholds(t: AgentHealthThresholds): boolean {
  const rate = (x: number) => Number.isFinite(x) && x > 0 && x <= 1;
  return (
    Number.isInteger(t.minTasks) &&
    t.minTasks >= 1 &&
    Number.isInteger(t.quarantineDenials) &&
    t.quarantineDenials >= 1 &&
    rate(t.degradedFailureRate) &&
    rate(t.degradedDenialRate) &&
    rate(t.quarantineFailureRate) &&
    rate(t.quarantineDenialRate) &&
    t.degradedFailureRate <= t.quarantineFailureRate &&
    t.degradedDenialRate <= t.quarantineDenialRate
  );
}

/** Pure and deterministic: the same sample and thresholds always give the same verdict. */
export function classifyAgentHealth(
  sample: AgentHealthSample,
  thresholds: AgentHealthThresholds = DEFAULT_AGENT_HEALTH_THRESHOLDS,
): AgentHealthAssessment {
  if (!validThresholds(thresholds)) throw new RangeError('invalid agent health thresholds');
  const counts = [sample.total, sample.succeeded, sample.failed, sample.denied];
  if (
    counts.some((n) => !Number.isInteger(n) || n < 0) ||
    sample.succeeded + sample.failed + sample.denied > sample.total
  ) {
    throw new RangeError('invalid agent health sample');
  }
  if (sample.total < thresholds.minTasks) return { verdict: 'insufficient_data', reasons: ['too_few_tasks'] };
  const failureRate = sample.failed / sample.total;
  const denialRate = sample.denied / sample.total;
  const quarantine: AgentHealthReason[] = [];
  if (failureRate >= thresholds.quarantineFailureRate) quarantine.push('failure_rate');
  if (denialRate >= thresholds.quarantineDenialRate) quarantine.push('denial_rate');
  if (sample.denied >= thresholds.quarantineDenials) quarantine.push('denial_count');
  if (quarantine.length) return { verdict: 'quarantine_recommended', reasons: quarantine };
  const degraded: AgentHealthReason[] = [];
  if (failureRate >= thresholds.degradedFailureRate) degraded.push('failure_rate');
  if (denialRate >= thresholds.degradedDenialRate) degraded.push('denial_rate');
  return degraded.length ? { verdict: 'degraded', reasons: degraded } : { verdict: 'healthy', reasons: [] };
}

export const MIN_HEALTH_WINDOW_MINUTES = 5;
export const MAX_HEALTH_WINDOW_MINUTES = 7 * 24 * 60;

export interface AgentHealthReport extends AgentHealthAssessment {
  profileId: string;
  profileStatus: AgentProfile['status'];
  windowMinutes: number;
  sample: AgentHealthSample;
}

function requireAdmin(actor: WorkspaceActor): void {
  if (actor.kind !== 'member' || (actor.role !== 'owner' && actor.role !== 'manager')) {
    throw forbidden('permission_denied', 'only owners and managers manage digital assistants');
  }
}

function checkWindow(minutes: number): void {
  if (!Number.isInteger(minutes) || minutes < MIN_HEALTH_WINDOW_MINUTES || minutes > MAX_HEALTH_WINDOW_MINUTES) {
    throw validation('invalid_window', 'the health window must be 5 minutes to 7 days');
  }
}

interface CountRow {
  total: number;
  succeeded: number;
  failed: number;
  denied: number;
}

async function sampleFor(
  tx: Tx,
  workspaceId: string,
  profileId: string,
  windowMinutes: number,
): Promise<AgentHealthSample> {
  const { rows } = await tx.query<CountRow>(
    `SELECT count(*)::int AS total,
            (count(*) FILTER (WHERE status = 'succeeded'))::int AS succeeded,
            (count(*) FILTER (WHERE status = 'failed'))::int AS failed,
            (count(*) FILTER (WHERE status = 'denied'))::int AS denied
       FROM app.agent_tasks
      WHERE workspace_id = $1 AND profile_id = $2
        AND finished_at IS NOT NULL AND finished_at >= now() - make_interval(mins => $3)`,
    [workspaceId, profileId, windowMinutes],
  );
  return rows[0] ?? { total: 0, succeeded: 0, failed: 0, denied: 0 };
}

/** Reads how the assistant's tasks finished in the window. Owners and managers of the workspace only. */
export async function assessAgentHealth(
  pool: Pool,
  access: { userId: string; workspaceId: string; correlationId: string },
  input: { profileId: string; windowMinutes?: number; thresholds?: AgentHealthThresholds },
): Promise<AgentHealthReport> {
  const windowMinutes = input.windowMinutes ?? 60;
  checkWindow(windowMinutes);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireAdmin(actor);
    const profile = await loadProfile(tx, actor.workspaceId, input.profileId);
    if (!profile) throw notFound('agent_profile');
    const sample = await sampleFor(tx, actor.workspaceId, input.profileId, windowMinutes);
    return {
      ...classifyAgentHealth(sample, input.thresholds),
      profileId: profile.id,
      profileStatus: profile.status,
      windowMinutes,
      sample,
    };
  });
}

export type QuarantineOutcome =
  | { quarantined: true; report: AgentHealthReport }
  | { quarantined: false; reason: 'not_recommended' | 'not_active'; report: AgentHealthReport };

/**
 * Quarantines an active assistant whose recent tasks recommend it, in one transaction with an audit
 * record that carries the reasons and counts (never task text). Anything else changes nothing.
 */
export async function quarantineIfUnhealthy(
  pool: Pool,
  access: { userId: string; workspaceId: string; correlationId: string },
  input: { profileId: string; windowMinutes?: number; thresholds?: AgentHealthThresholds },
): Promise<QuarantineOutcome> {
  const windowMinutes = input.windowMinutes ?? 60;
  checkWindow(windowMinutes);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireAdmin(actor);
    const profile = await loadProfile(tx, actor.workspaceId, input.profileId, true);
    if (!profile) throw notFound('agent_profile');
    const sample = await sampleFor(tx, actor.workspaceId, input.profileId, windowMinutes);
    const assessment = classifyAgentHealth(sample, input.thresholds);
    const report: AgentHealthReport = {
      ...assessment,
      profileId: profile.id,
      profileStatus: profile.status,
      windowMinutes,
      sample,
    };
    if (assessment.verdict !== 'quarantine_recommended')
      return { quarantined: false, reason: 'not_recommended', report };
    if (profile.status !== 'active') return { quarantined: false, reason: 'not_active', report };
    const { rowCount } = await tx.query(
      `UPDATE app.agent_profiles SET status = 'quarantined', health_quarantined_by = $3, version = version + 1,
         updated_at = now()
        WHERE workspace_id = $1 AND id = $2 AND status = 'active'`,
      [actor.workspaceId, profile.id, actor.userId],
    );
    if (rowCount !== 1) throw conflict('stale_profile', 'the assistant changed; reload');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'agent_profile.status_changed',
      outcome: 'success',
      targetType: 'agent_profile',
      targetId: profile.id,
      correlationId: access.correlationId,
      metadata: {
        status: 'quarantined',
        trigger: 'health',
        reasons: assessment.reasons.join(','),
        total: sample.total,
        failed: sample.failed,
        denied: sample.denied,
        windowMinutes,
      },
    });
    return { quarantined: true, report: { ...report, profileStatus: 'quarantined' } };
  });
}
