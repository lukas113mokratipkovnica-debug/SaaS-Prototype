import type { WorkspaceActor } from '@saas/authorization';
import { hasModulePermission } from '@saas/module-kernel';
import type { AnyTool } from './definitions.js';

/**
 * Policy Guard (spec §12, Amendment §6). A pure, deny-by-default decision over TRUSTED context
 * that the tool gateway loads itself from the database for every call. The model contributes only
 * a tool id and arguments; nothing it sends (tier, scope, lease, approval, workspace) is an input
 * here. Higher tier never means more authority: the tier only restricts.
 */
export const POLICY_VERSION_F4 = 'f4-2026-12-09.1';

export const AUTONOMY_LEVELS = [
  'read_only',
  'draft',
  'approved_execution',
  'bounded_autonomous',
  'sandbox_engineering',
] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export interface TrustedProfile {
  id: string;
  status: 'active' | 'paused' | 'quarantined' | 'retired';
  tier: number;
  autonomy: AutonomyLevel;
  visibility: 'shared' | 'private';
  allowedTools: readonly string[];
  policyVersion: string;
  maxToolCalls: number;
}

export interface TrustedTask {
  id: string;
  /** The member who started the task; only they or an owner/manager may approve its actions. */
  initiatorUserId: string;
  status: string;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  fencingToken: number;
  toolCallsUsed: number;
  /** Calls of this tool already made in this task. */
  callsOfThisTool: number;
  deadlineAt: Date;
}

export interface TrustedApproval {
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
  expiresAt: Date;
  /** Approver re-resolved now; null when they lost their membership. */
  approver: WorkspaceActor | null;
}

export interface GuardInput {
  tool: AnyTool | undefined;
  profile: TrustedProfile;
  /** Delegating member, re-resolved for this call; null when membership is gone. */
  actor: WorkspaceActor | null;
  /** Private assistants: is the delegating member on the allowlist? */
  onAllowlist: boolean;
  entitled: boolean;
  task: TrustedTask;
  /** The executor's own lease claim (from the runtime, not from the model). */
  lease: { owner: string; fencingToken: number };
  /** Validated input (after schema parsing); used for the monetary limit. */
  input: unknown;
  /** Approval bound to this exact action hash, if one exists. */
  approval: TrustedApproval | null;
  now: Date;
}

export type GuardDecision =
  | { decision: 'allow'; usesApproval: boolean }
  | { decision: 'needs_approval'; reason: string }
  | { decision: 'deny'; reason: string };

const deny = (reason: string): GuardDecision => ({ decision: 'deny', reason });

export function decide(input: GuardInput): GuardDecision {
  const { tool, profile, actor, task, now } = input;
  if (!tool) return deny('unknown_tool');
  if (profile.policyVersion !== POLICY_VERSION_F4) return deny('policy_version_mismatch');
  if (profile.status !== 'active') return deny('profile_not_active');
  if (!profile.allowedTools.includes(tool.id)) return deny('tool_not_allowed_for_profile');
  // Tier 5 and sandbox mode never cause business effects (F7 adds an isolated sandbox).
  if (tool.effect !== 'none' && (profile.tier >= 5 || profile.autonomy === 'sandbox_engineering')) {
    return deny('tier_or_mode_forbids_effects');
  }
  if (tool.effect !== 'none' && profile.autonomy === 'read_only') return deny('read_only_autonomy');
  if (tool.effect === 'external') return deny('external_effects_not_enabled');
  if (actor === null) return deny('delegator_not_a_member');
  if (actor.kind !== 'member') return deny('support_access_cannot_delegate');
  if (profile.visibility === 'private' && !input.onAllowlist) return deny('not_on_private_allowlist');
  if (!tool.anyPermission.some((p) => hasModulePermission(actor, p))) return deny('delegator_lacks_permission');
  if (!input.entitled) return deny('module_not_enabled');
  // Execution ownership: only the current lease holder with the current fencing token may act.
  if (task.status !== 'running') return deny('task_not_running');
  if (
    task.leaseOwner !== input.lease.owner ||
    task.fencingToken !== input.lease.fencingToken ||
    task.leaseExpiresAt === null ||
    task.leaseExpiresAt.getTime() <= now.getTime()
  ) {
    return deny('stale_lease');
  }
  if (task.deadlineAt.getTime() <= now.getTime()) return deny('deadline_exceeded');
  if (task.toolCallsUsed >= profile.maxToolCalls) return deny('tool_call_budget_exhausted');
  if (task.callsOfThisTool >= tool.maxCallsPerTask) return deny('tool_call_limit_reached');
  if (tool.monetaryLimitMinor !== null) {
    const amount = tool.monetaryAmountMinor?.(input.input) ?? Number.POSITIVE_INFINITY;
    if (!(amount <= tool.monetaryLimitMinor)) return deny('monetary_limit_exceeded');
  }
  if (tool.effect === 'none') return { decision: 'allow', usesApproval: false };

  // Risk and approval. `draft` and `approved_execution` need a human approval for every effect;
  // `bounded_autonomous` acts alone only on low-risk effects.
  const needsApproval = profile.autonomy !== 'bounded_autonomous' || tool.risk !== 'low';
  if (!needsApproval) return { decision: 'allow', usesApproval: false };
  const approval = input.approval;
  if (approval === null || approval.status === 'pending')
    return { decision: 'needs_approval', reason: `risk_${tool.risk}` };
  if (approval.status !== 'approved') return deny(`approval_${approval.status}`);
  if (approval.expiresAt.getTime() <= now.getTime()) return deny('approval_expired');
  // The approver must still be a member who could perform the action themself.
  const approver = approval.approver;
  if (approver === null || approver.kind !== 'member') return deny('approver_not_a_member');
  if (approver.userId !== task.initiatorUserId && approver.role !== 'owner' && approver.role !== 'manager') {
    return deny('approver_not_entitled');
  }
  if (!tool.anyPermission.some((p) => hasModulePermission(approver, p))) return deny('approver_lacks_permission');
  return { decision: 'allow', usesApproval: true };
}
