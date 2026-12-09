// Policy Guard decision matrix (pure, deterministic). The model is assumed hostile: nothing it
// could send is an input to `decide`; these tests vary only server-loaded context.
import type { WorkspaceActor } from '@saas/authorization';
import { describe, expect, it } from 'vitest';
import { actionHash, defineTool, ToolRegistry } from './definitions.js';
import { F3_TOOLS } from './f3-tools.js';
import type { GuardInput } from './guard.js';
import { decide, POLICY_VERSION_F4 } from './guard.js';

const registry = new ToolRegistry(F3_TOOLS);
function tool(id: string) {
  const t = registry.get(id);
  if (!t) throw new Error(`missing ${id}`);
  return t;
}
const now = new Date('2026-12-09T12:00:00Z');
const later = new Date('2026-12-09T12:05:00Z');
const customer: WorkspaceActor = { kind: 'member', userId: 'u1', tenantId: 't', workspaceId: 'w', role: 'customer' };
const lead: WorkspaceActor = { kind: 'member', userId: 'u2', tenantId: 't', workspaceId: 'w', role: 'shift_lead' };

function input(overrides: Partial<GuardInput> = {}, toolId = 'booking.book_own@1'): GuardInput {
  return {
    tool: registry.get(toolId),
    profile: {
      id: 'p',
      status: 'active',
      tier: 2,
      autonomy: 'bounded_autonomous',
      visibility: 'shared',
      allowedTools: F3_TOOLS.map((t) => t.id),
      policyVersion: POLICY_VERSION_F4,
      maxToolCalls: 5,
    },
    actor: customer,
    onAllowlist: false,
    entitled: true,
    task: {
      id: 'task',
      initiatorUserId: 'u1',
      status: 'running',
      leaseOwner: 'w1',
      leaseExpiresAt: later,
      fencingToken: 3,
      toolCallsUsed: 0,
      callsOfThisTool: 0,
      deadlineAt: later,
    },
    lease: { owner: 'w1', fencingToken: 3 },
    input: {},
    approval: null,
    now,
    ...overrides,
  };
}

describe('Policy Guard', () => {
  it('allows a permitted low-risk action for a bounded autonomous profile', () => {
    expect(decide(input())).toEqual({ decision: 'allow', usesApproval: false });
  });

  it.each([
    ['unknown tool', { tool: undefined }, 'unknown_tool'],
    [
      'policy version drift fails closed',
      { profile: { ...input().profile, policyVersion: 'old' } },
      'policy_version_mismatch',
    ],
    ['paused profile', { profile: { ...input().profile, status: 'paused' as const } }, 'profile_not_active'],
    ['quarantined profile', { profile: { ...input().profile, status: 'quarantined' as const } }, 'profile_not_active'],
    [
      'tool not on the profile allowlist',
      { profile: { ...input().profile, allowedTools: [] } },
      'tool_not_allowed_for_profile',
    ],
    ['Tier 5 never causes effects', { profile: { ...input().profile, tier: 5 } }, 'tier_or_mode_forbids_effects'],
    ['read-only autonomy', { profile: { ...input().profile, autonomy: 'read_only' as const } }, 'read_only_autonomy'],
    ['delegator lost membership', { actor: null }, 'delegator_not_a_member'],
    [
      'support access cannot delegate',
      {
        actor: {
          kind: 'support',
          userId: 's',
          tenantId: 't',
          workspaceId: 'w',
          role: 'support_readonly',
          grantId: 'g',
        } as WorkspaceActor,
      },
      'support_access_cannot_delegate',
    ],
    [
      'private assistant, not allowlisted',
      { profile: { ...input().profile, visibility: 'private' as const } },
      'not_on_private_allowlist',
    ],
    [
      'delegator lacks the permission (staff tool for a customer)',
      { tool: registry.get('tasks.create@1') },
      'delegator_lacks_permission',
    ],
    ['module not enabled', { entitled: false }, 'module_not_enabled'],
    ['task not running', { task: { ...input().task, status: 'cancelled' } }, 'task_not_running'],
    ['forged lease owner', { lease: { owner: 'attacker', fencingToken: 3 } }, 'stale_lease'],
    ['stale fencing token', { lease: { owner: 'w1', fencingToken: 2 } }, 'stale_lease'],
    ['expired lease', { task: { ...input().task, leaseExpiresAt: now } }, 'stale_lease'],
    ['deadline passed', { task: { ...input().task, deadlineAt: now } }, 'deadline_exceeded'],
    ['tool call budget', { task: { ...input().task, toolCallsUsed: 5 } }, 'tool_call_budget_exhausted'],
    [
      'per-tool limit (one booking per task)',
      { task: { ...input().task, callsOfThisTool: 1 } },
      'tool_call_limit_reached',
    ],
  ])('denies: %s', (_name, overrides, reason) => {
    expect(decide(input(overrides as Partial<GuardInput>))).toEqual({ decision: 'deny', reason });
  });

  it('higher tier never adds authority: a Tier 4 profile with the same tools gets the same denials', () => {
    const t4 = input({ profile: { ...input().profile, tier: 4 }, tool: registry.get('tasks.create@1') });
    expect(decide(t4)).toEqual({ decision: 'deny', reason: 'delegator_lacks_permission' });
  });

  it('asks for approval for medium risk and for every effect in draft/approved_execution', () => {
    expect(decide(input({}, 'booking.cancel_own@1'))).toEqual({ decision: 'needs_approval', reason: 'risk_medium' });
    expect(decide(input({ profile: { ...input().profile, autonomy: 'draft' } }))).toEqual({
      decision: 'needs_approval',
      reason: 'risk_low',
    });
    expect(decide(input({ profile: { ...input().profile, autonomy: 'approved_execution' } }))).toMatchObject({
      decision: 'needs_approval',
    });
  });

  it('accepts only an approved, unexpired approval from a member who could act', () => {
    const base = input({}, 'booking.cancel_own@1');
    const ok = { status: 'approved' as const, expiresAt: later, approver: customer };
    expect(decide({ ...base, approval: ok })).toEqual({ decision: 'allow', usesApproval: true });
    expect(decide({ ...base, approval: { ...ok, expiresAt: now } })).toEqual({
      decision: 'deny',
      reason: 'approval_expired',
    });
    expect(decide({ ...base, approval: { ...ok, status: 'rejected' } })).toEqual({
      decision: 'deny',
      reason: 'approval_rejected',
    });
    expect(decide({ ...base, approval: { ...ok, status: 'consumed' } })).toEqual({
      decision: 'deny',
      reason: 'approval_consumed',
    });
    expect(decide({ ...base, approval: { ...ok, approver: null } })).toEqual({
      decision: 'deny',
      reason: 'approver_not_a_member',
    });
    // A shift lead is neither the initiator nor an owner/manager.
    expect(decide({ ...base, approval: { ...ok, approver: lead } })).toEqual({
      decision: 'deny',
      reason: 'approver_not_entitled',
    });
    // Another customer holds the same permission but did not start the task.
    const other: WorkspaceActor = { ...customer, userId: 'u9' };
    expect(decide({ ...base, approval: { ...ok, approver: other } })).toEqual({
      decision: 'deny',
      reason: 'approver_not_entitled',
    });
    // An owner may approve, but only actions they could perform themself.
    const owner: WorkspaceActor = { ...lead, userId: 'u3', role: 'owner' };
    expect(decide({ ...base, approval: { ...ok, approver: owner } })).toEqual({
      decision: 'deny',
      reason: 'approver_lacks_permission',
    });
  });

  it('binds approvals to the exact action: other arguments or another task give another hash', () => {
    const a = actionHash('booking.book_own@1', 'w', 'task', { startsAt: '2026-12-11T10:00:00+01:00' });
    expect(actionHash('booking.book_own@1', 'w', 'task', { startsAt: '2026-12-11T10:00:00+01:00' })).toBe(a);
    expect(actionHash('booking.book_own@1', 'w', 'task', { startsAt: '2026-12-11T11:00:00+01:00' })).not.toBe(a);
    expect(actionHash('booking.book_own@1', 'w', 'task2', { startsAt: '2026-12-11T10:00:00+01:00' })).not.toBe(a);
    expect(actionHash('booking.book_own@1', 'w2', 'task', { startsAt: '2026-12-11T10:00:00+01:00' })).not.toBe(a);
  });

  it('enforces monetary limits and keeps external effects disabled', () => {
    const pay = defineTool({
      ...tool('booking.book_own@1'),
      id: 'payments.test@1',
      monetaryLimitMinor: 1000,
      monetaryAmountMinor: (i: { amountMinor: number }) => i.amountMinor,
    } as never);
    const p = { ...input().profile, allowedTools: ['payments.test@1'] };
    expect(decide(input({ tool: pay, profile: p, input: { amountMinor: 1001 } }))).toEqual({
      decision: 'deny',
      reason: 'monetary_limit_exceeded',
    });
    expect(decide(input({ tool: pay, profile: p, input: { amountMinor: 1000 } }))).toMatchObject({ decision: 'allow' });
    const external = defineTool({
      ...tool('booking.book_own@1'),
      id: 'mail.send@1',
      effect: 'external',
    } as never);
    expect(decide(input({ tool: external, profile: { ...p, allowedTools: ['mail.send@1'] } }))).toEqual({
      decision: 'deny',
      reason: 'external_effects_not_enabled',
    });
  });

  it('rejects malformed tool definitions at registration', () => {
    const t = tool('booking.book_own@1');
    expect(() => defineTool({ ...t, id: 'Bad Id' })).toThrow();
    expect(() => defineTool({ ...t, risk: 'read' })).toThrow();
    expect(() => defineTool({ ...t, idempotency: 'read_only' })).toThrow();
    expect(() => new ToolRegistry([t, t])).toThrow(/duplicate/);
  });

  it('validates tool arguments strictly (no extra fields such as workspace or approval flags)', () => {
    const book = tool('booking.book_own@1');
    const good = {
      resourceId: crypto.randomUUID(),
      serviceId: crypto.randomUUID(),
      startsAt: '2026-12-11T10:00:00+01:00',
    };
    expect(book.input.safeParse(good).success).toBe(true);
    expect(book.input.safeParse({ ...good, workspaceId: crypto.randomUUID() }).success).toBe(false);
    expect(book.input.safeParse({ ...good, approved: true }).success).toBe(false);
    expect(book.input.safeParse({ ...good, startsAt: 'Friday 10am' }).success).toBe(false);
  });
});
