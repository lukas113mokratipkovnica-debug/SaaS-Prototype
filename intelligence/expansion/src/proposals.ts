import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import { conflict, forbidden, hasModulePermission, notFound, validation } from '@saas/module-kernel';
import type { WorkspaceAccess } from '@saas/tenancy';
import { withWorkspace } from '@saas/tenancy';
import { z } from 'zod';
import { canonicalJson, sha256Hex } from './canonical.js';

/**
 * Expansion proposals (F7-05). A proposal describes a change; the validation pipeline records one
 * check per kind (unit, integration, security, dependency, performance, independent evaluation);
 * a human decides on a change report whose digest pins exactly what was seen. Approval needs every
 * required check passed in its latest run, an independent evaluation recorded by someone other
 * than the owner, and a decider other than the owner. Approval makes a release candidate and
 * deploys nothing. Everything is scoped by `withWorkspace` (membership, then forced RLS).
 */

export const CHECK_KINDS = [
  'unit',
  'integration',
  'security',
  'dependency',
  'performance',
  'independent_evaluation',
] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
export type ProposalStatus = 'proposed' | 'checks_failed' | 'approved' | 'rejected' | 'withdrawn';

const Text = (min: number, max: number) => z.string().trim().min(min).max(max);
const ProposalInput = z
  .object({
    title: Text(3, 140),
    problem: Text(10, 4000),
    justification: Text(10, 4000),
    scope: Text(3, 2000),
    expectedValue: Text(3, 2000),
    budgetMicro: z.number().int().min(0).max(1_000_000_000_000),
    authorProfileId: z.uuid().optional(),
  })
  .strict();
export type ProposalInput = z.input<typeof ProposalInput>;

const CheckInput = z
  .object({
    proposalId: z.uuid(),
    kind: z.enum(CHECK_KINDS),
    outcome: z.enum(['passed', 'failed']),
    evidenceSha256: z.string().regex(/^[0-9a-f]{64}$/),
    summary: Text(1, 1000),
  })
  .strict();
export type CheckInput = z.input<typeof CheckInput>;

const DecisionInput = z
  .object({
    proposalId: z.uuid(),
    decision: z.enum(['approved', 'rejected']),
    reason: Text(3, 1000),
    reportSha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type DecisionInput = z.input<typeof DecisionInput>;

export interface CheckView {
  kind: CheckKind;
  outcome: 'passed' | 'failed';
  evidenceSha256: string;
  summary: string;
  recordedBy: string;
}

export interface ChangeReport {
  proposalId: string;
  title: string;
  status: ProposalStatus;
  version: number;
  ownerUserId: string;
  authorKind: 'user' | 'agent';
  authorProfileId: string | null;
  scope: string;
  budgetMicro: number;
  checks: CheckView[];
  missing: CheckKind[];
  failed: CheckKind[];
  approvable: boolean;
  reportSha256: string;
}

type Member = Extract<WorkspaceActor, { kind: 'member' }>;

function requireCurator(actor: WorkspaceActor): asserts actor is Member {
  if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
    throw forbidden('permission_denied', 'only staff who configure operations manage expansion proposals');
  }
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw validation('invalid_input', 'invalid expansion proposal input');
  return r.data;
}

interface ProposalRow {
  id: string;
  title: string;
  scope: string;
  budget_micro: string;
  author_kind: 'user' | 'agent';
  author_profile_id: string | null;
  owner_user_id: string;
  status: ProposalStatus;
  version: number;
}

async function loadProposal(tx: Tx, workspaceId: string, id: string, lock: boolean): Promise<ProposalRow> {
  const r = await tx.query<ProposalRow>(
    `SELECT id, title, scope, budget_micro, author_kind, author_profile_id, owner_user_id, status, version
       FROM app.expansion_proposals WHERE workspace_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
    [workspaceId, id],
  );
  const row = r.rows[0];
  if (!row) throw notFound('expansion_proposal');
  return row;
}

async function latestChecks(tx: Tx, workspaceId: string, proposalId: string): Promise<CheckView[]> {
  const r = await tx.query<{
    kind: CheckKind;
    outcome: 'passed' | 'failed';
    evidence_sha256: string;
    summary: string;
    recorded_by: string;
  }>(
    `SELECT DISTINCT ON (kind) kind, outcome, evidence_sha256, summary, recorded_by
       FROM app.expansion_checks WHERE workspace_id = $1 AND proposal_id = $2
      ORDER BY kind, created_at DESC, id DESC`,
    [workspaceId, proposalId],
  );
  return r.rows.map((c) => ({
    kind: c.kind,
    outcome: c.outcome,
    evidenceSha256: c.evidence_sha256,
    summary: c.summary,
    recordedBy: c.recorded_by,
  }));
}

function report(row: ProposalRow, checks: CheckView[]): ChangeReport {
  const have = new Set(checks.map((c) => c.kind));
  const missing = CHECK_KINDS.filter((k) => !have.has(k));
  const failed = checks.filter((c) => c.outcome === 'failed').map((c) => c.kind);
  const body = {
    proposalId: row.id,
    title: row.title,
    status: row.status,
    version: row.version,
    ownerUserId: row.owner_user_id,
    authorKind: row.author_kind,
    authorProfileId: row.author_profile_id,
    scope: row.scope,
    budgetMicro: Number(row.budget_micro),
    checks,
    missing,
    failed,
    approvable: row.status === 'proposed' && missing.length === 0 && failed.length === 0,
  };
  return { ...body, reportSha256: sha256Hex(canonicalJson(body)) };
}

async function audit(
  tx: Tx,
  actor: Member,
  access: WorkspaceAccess,
  action: string,
  targetId: string,
  metadata: Record<string, string | number | boolean | null>,
) {
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType: 'user',
    actorId: actor.userId,
    action,
    outcome: 'success',
    targetType: 'expansion_proposal',
    targetId,
    correlationId: access.correlationId,
    metadata,
  });
}

/** File a proposal. With `authorProfileId` the member files it on behalf of an active assistant. */
export async function createProposal(pool: Pool, access: WorkspaceAccess, raw: ProposalInput): Promise<ChangeReport> {
  const input = parse(ProposalInput, raw);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    if (input.authorProfileId !== undefined) {
      const p = await tx.query<{ status: string }>(
        `SELECT status FROM app.agent_profiles WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, input.authorProfileId],
      );
      if (p.rows[0]?.status !== 'active')
        throw conflict('author_not_active', 'the authoring assistant does not exist or is not active');
    }
    const id = randomUUID();
    await tx.query(
      `INSERT INTO app.expansion_proposals (tenant_id, workspace_id, id, title, problem, justification, scope, expected_value,
         budget_micro, author_kind, author_profile_id, owner_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        actor.tenantId,
        actor.workspaceId,
        id,
        input.title,
        input.problem,
        input.justification,
        input.scope,
        input.expectedValue,
        input.budgetMicro,
        input.authorProfileId === undefined ? 'user' : 'agent',
        input.authorProfileId ?? null,
        actor.userId,
      ],
    );
    await audit(tx, actor, access, 'expansion.proposal_created', id, {
      authorKind: input.authorProfileId === undefined ? 'user' : 'agent',
    });
    return report(await loadProposal(tx, actor.workspaceId, id, false), []);
  });
}

/** Record one check result. A later result of the same kind supersedes the earlier one. */
export async function recordCheck(pool: Pool, access: WorkspaceAccess, raw: CheckInput): Promise<ChangeReport> {
  const input = parse(CheckInput, raw);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    const row = await loadProposal(tx, actor.workspaceId, input.proposalId, true);
    if (row.status !== 'proposed' && row.status !== 'checks_failed')
      throw conflict('proposal_closed', 'the proposal is already decided');
    if (input.kind === 'independent_evaluation' && actor.userId === row.owner_user_id) {
      throw forbidden(
        'independent_reviewer_required',
        'the owner of a proposal cannot record its independent evaluation',
      );
    }
    await tx.query(
      `INSERT INTO app.expansion_checks (tenant_id, workspace_id, id, proposal_id, kind, outcome, evidence_sha256, summary, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        actor.tenantId,
        actor.workspaceId,
        randomUUID(),
        row.id,
        input.kind,
        input.outcome,
        input.evidenceSha256,
        input.summary,
        actor.userId,
      ],
    );
    const checks = await latestChecks(tx, actor.workspaceId, row.id);
    const status: ProposalStatus = checks.some((c) => c.outcome === 'failed') ? 'checks_failed' : 'proposed';
    if (status !== row.status) {
      await tx.query(
        `UPDATE app.expansion_proposals SET status = $3, version = version + 1, updated_at = clock_timestamp() WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, row.id, status],
      );
    }
    await audit(tx, actor, access, 'expansion.check_recorded', row.id, { kind: input.kind, outcome: input.outcome });
    return report(await loadProposal(tx, actor.workspaceId, row.id, false), checks);
  });
}

/** The change report a decision is taken on. Its digest changes whenever anything in it changes. */
export async function getChangeReport(pool: Pool, access: WorkspaceAccess, proposalId: string): Promise<ChangeReport> {
  const id = parse(z.uuid(), proposalId);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    const row = await loadProposal(tx, actor.workspaceId, id, false);
    return report(row, await latestChecks(tx, actor.workspaceId, id));
  });
}

/** Approve or reject. Approval: all checks passed, the report unchanged, a decider who is not the owner. */
export async function decideProposal(pool: Pool, access: WorkspaceAccess, raw: DecisionInput): Promise<ChangeReport> {
  const input = parse(DecisionInput, raw);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    const row = await loadProposal(tx, actor.workspaceId, input.proposalId, true);
    if (row.status !== 'proposed' && row.status !== 'checks_failed')
      throw conflict('proposal_closed', 'the proposal is already decided');
    const current = report(row, await latestChecks(tx, actor.workspaceId, row.id));
    if (current.reportSha256 !== input.reportSha256)
      throw conflict('report_changed', 'the change report changed; reload it');
    if (input.decision === 'approved') {
      if (actor.userId === row.owner_user_id)
        throw forbidden('independent_approval_required', 'the owner of a proposal cannot approve it');
      if (!current.approvable) {
        throw conflict('checks_incomplete', 'every required check must have passed in its latest run', {
          missing: current.missing.join(','),
          failed: current.failed.join(','),
        });
      }
    }
    await tx.query(
      `INSERT INTO app.expansion_decisions (tenant_id, workspace_id, id, proposal_id, decision, reason, report_sha256, decided_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        actor.tenantId,
        actor.workspaceId,
        randomUUID(),
        row.id,
        input.decision,
        input.reason,
        current.reportSha256,
        actor.userId,
      ],
    );
    await tx.query(
      `UPDATE app.expansion_proposals SET status = $3, version = version + 1, updated_at = clock_timestamp() WHERE workspace_id = $1 AND id = $2`,
      [actor.workspaceId, row.id, input.decision],
    );
    await audit(tx, actor, access, `expansion.proposal_${input.decision}`, row.id, {
      reportSha256: current.reportSha256,
    });
    return report(
      await loadProposal(tx, actor.workspaceId, row.id, false),
      await latestChecks(tx, actor.workspaceId, row.id),
    );
  });
}
