import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { Pool, Tx } from '@saas/db';
import { forbidden, hasModulePermission, validation } from '@saas/module-kernel';
import type { WorkspaceAccess } from '@saas/tenancy';
import { withWorkspace } from '@saas/tenancy';
import { z } from 'zod';
import { REDACTION_VERSION, redactText } from './redaction.js';

/**
 * Validated feedback (F6). Any member of the workspace can submit a rating and an optional
 * comment about an assistant answer. The server redacts the comment before it is stored and marks
 * the record eval-eligible only when the workspace had consented to learning use at that moment.
 * Staff who configure operations set the consent and read the eval-eligible export. The export
 * requires the consent to be in force NOW, so a withdrawal removes all earlier records from it.
 * Feedback is evaluation evidence only: nothing here trains or fine-tunes a model.
 */

const FeedbackInput = z
  .object({
    subjectRef: z.string().min(1).max(120),
    rating: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
    comment: z.string().max(4000).optional(),
  })
  .strict();
export type FeedbackInput = z.input<typeof FeedbackInput>;

export interface SubmittedFeedback {
  feedbackId: string;
  evalEligible: boolean;
  redactions: number;
}

export interface EvalFeedbackRecord {
  feedbackId: string;
  subjectRef: string;
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface EvalFeedbackExport {
  consentAllowed: boolean;
  records: EvalFeedbackRecord[];
}

const MAX_EXPORT = 1000;

function requireMember(actor: { kind: string }): void {
  if (actor.kind !== 'member') throw forbidden('permission_denied', 'members only');
}

async function currentConsent(tx: Tx, workspaceId: string): Promise<{ id: string; allowed: boolean } | null> {
  const r = await tx.query<{ id: string; allowed: boolean }>(
    `SELECT id, allowed FROM app.learning_consents WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [workspaceId],
  );
  return r.rows[0] ?? null;
}

/** Record the workspace decision about learning use. Staff who configure operations only. */
export async function setLearningConsent(
  pool: Pool,
  access: WorkspaceAccess,
  input: { allowed: boolean },
): Promise<{ consentId: string }> {
  if (typeof input.allowed !== 'boolean') throw validation('invalid_input', 'allowed must be a boolean');
  return withWorkspace(pool, access, async (tx, actor) => {
    if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
      throw forbidden('permission_denied', 'only staff who configure operations set the learning consent');
    }
    const consentId = randomUUID();
    await tx.query(
      `INSERT INTO app.learning_consents (tenant_id, workspace_id, id, allowed, created_by) VALUES ($1, $2, $3, $4, $5)`,
      [actor.tenantId, actor.workspaceId, consentId, input.allowed, actor.userId],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.consent_changed',
      outcome: 'success',
      targetType: 'learning_consent',
      targetId: consentId,
      correlationId: access.correlationId,
      metadata: { allowed: input.allowed },
    });
    return { consentId };
  });
}

/** Store one feedback record. The comment is redacted here; the raw text is never persisted. */
export async function submitFeedback(
  pool: Pool,
  access: WorkspaceAccess,
  rawInput: FeedbackInput,
): Promise<SubmittedFeedback> {
  const parsed = FeedbackInput.safeParse(rawInput);
  if (!parsed.success) throw validation('invalid_input', 'invalid feedback');
  const input = parsed.data;
  const redacted = input.comment === undefined ? null : redactText(input.comment.trim());
  const comment = redacted === null || redacted.text === '' ? null : redacted.text.slice(0, 1000);
  const redactions = redacted?.redactions ?? 0;
  return withWorkspace(pool, access, async (tx, actor) => {
    requireMember(actor);
    const consent = await currentConsent(tx, actor.workspaceId);
    const evalEligible = consent?.allowed === true;
    const feedbackId = randomUUID();
    await tx.query(
      `INSERT INTO app.feedback_records (tenant_id, workspace_id, id, subject_ref, rating, comment_redacted, redactions,
         redaction_version, consent_id, eval_eligible, submitted_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        actor.tenantId,
        actor.workspaceId,
        feedbackId,
        input.subjectRef,
        input.rating,
        comment,
        redactions,
        REDACTION_VERSION,
        consent?.id ?? null,
        evalEligible,
        actor.userId,
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.feedback_submitted',
      outcome: 'success',
      targetType: 'feedback_record',
      targetId: feedbackId,
      correlationId: access.correlationId,
      metadata: { rating: input.rating, redactions, evalEligible },
    });
    return { feedbackId, evalEligible, redactions };
  });
}

/** Eval-eligible feedback of this workspace, newest first. Empty while consent is not in force. */
export async function exportEvalFeedback(
  pool: Pool,
  access: WorkspaceAccess,
  options: { limit?: number } = {},
): Promise<EvalFeedbackExport> {
  const limit = options.limit ?? 200;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_EXPORT)
    throw validation('invalid_limit', `limit must be 1 to ${String(MAX_EXPORT)}`);
  return withWorkspace(pool, access, async (tx, actor) => {
    if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
      throw forbidden('permission_denied', 'only staff who configure operations export feedback');
    }
    const consent = await currentConsent(tx, actor.workspaceId);
    if (consent?.allowed !== true) return { consentAllowed: false, records: [] };
    const r = await tx.query<{
      id: string;
      subject_ref: string;
      rating: number;
      comment_redacted: string | null;
      created_at: Date;
    }>(
      `SELECT id, subject_ref, rating, comment_redacted, created_at FROM app.feedback_records
        WHERE workspace_id = $1 AND eval_eligible ORDER BY created_at DESC, id DESC LIMIT $2`,
      [actor.workspaceId, limit],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.feedback_exported',
      outcome: 'success',
      targetType: 'feedback_export',
      correlationId: access.correlationId,
      metadata: { count: r.rows.length },
    });
    return {
      consentAllowed: true,
      records: r.rows.map((row) => ({
        feedbackId: row.id,
        subjectRef: row.subject_ref,
        rating: row.rating,
        comment: row.comment_redacted,
        createdAt: row.created_at.toISOString(),
      })),
    };
  });
}
