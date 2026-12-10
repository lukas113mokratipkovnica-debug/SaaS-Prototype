import { createHash, randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { Pool, Tx } from '@saas/db';
import { conflict, forbidden, hasModulePermission, validation } from '@saas/module-kernel';
import { LANGUAGES } from '@saas/intel-gateway';
import type { WorkspaceActor } from '@saas/authorization';
import { withWorkspace } from '@saas/tenancy';
import { z } from 'zod';

/**
 * Approved business knowledge (Phase 04 §4). Staff with `operations.configure` write and approve
 * documents; assistants only read APPROVED documents of their audience. Retrieval applies the
 * workspace (RLS + explicit predicate), status, audience and retention filters in the SQL WHERE
 * clause, i.e. BEFORE ranking, so no other tenant's or audience's text is ever ranked or returned.
 * Retrieved text is untrusted data: the runtime puts it into a delimited data block and nothing in
 * it can change tools, scopes or approvals.
 */
const DocumentInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(8000),
    // English is the only application language (ADR-0019); documents stored earlier keep theirs.
    locale: z.enum(LANGUAGES).default('en'),
    audience: z.enum(['customers', 'staff']),
    sourceRef: z.string().trim().min(1).max(300),
    // Licence of the text (FI-0089): "internal" for what the business writes itself.
    license: z.string().trim().min(1).max(200).default('internal'),
    retainDays: z.number().int().min(1).max(3650).nullable().default(null),
  })
  .strict();
export type KnowledgeDocumentInput = z.input<typeof DocumentInput>;

type Access = { userId: string; workspaceId: string; correlationId: string };

type Actor = WorkspaceActor;
type ParsedDocument = z.output<typeof DocumentInput>;

/** Batch import limit: one transaction, bounded work (FI-0089). */
export const KNOWLEDGE_IMPORT_MAX = 500;

function parseDocument(raw: KnowledgeDocumentInput, index?: number): ParsedDocument {
  const parsed = DocumentInput.safeParse(raw);
  if (!parsed.success) {
    const where = index === undefined ? '' : `document ${index + 1}: `;
    throw validation('invalid_document', `${where}${parsed.error.issues[0]?.message ?? 'invalid document'}`);
  }
  return parsed.data;
}

function requireKnowledgeManager(actor: Actor): void {
  if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
    throw forbidden('permission_denied', 'only staff who configure operations manage knowledge');
  }
}

/**
 * Insert one draft, or return the id of the document with the same title and body in this
 * workspace (one document per content digest). Audits only a new document.
 */
async function insertDocument(
  tx: Tx,
  actor: Actor,
  input: ParsedDocument,
  correlationId: string,
  action = 'knowledge.document_added',
): Promise<{ id: string; created: boolean }> {
  const sha = createHash('sha256').update(`${input.title}\n${input.body}`).digest('hex');
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO app.knowledge_documents (tenant_id, workspace_id, id, title, body, locale, audience, status,
       source_ref, license, content_sha256, created_by, retain_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',$8,$9,$10,$11, CASE WHEN $12::int IS NULL THEN NULL ELSE now() + make_interval(days => $12::int) END)
     ON CONFLICT (workspace_id, content_sha256) DO NOTHING
     RETURNING id`,
    [
      actor.tenantId,
      actor.workspaceId,
      randomUUID(),
      input.title,
      input.body,
      input.locale,
      input.audience,
      input.sourceRef,
      input.license,
      sha,
      actor.userId,
      input.retainDays,
    ],
  );
  const created = rows[0]?.id;
  if (created === undefined) {
    const existing = await tx.query<{ id: string }>(
      `SELECT id FROM app.knowledge_documents WHERE workspace_id = $1 AND content_sha256 = $2`,
      [actor.workspaceId, sha],
    );
    const id = existing.rows[0]?.id;
    if (id === undefined) throw conflict('document_conflict', 'document could not be stored');
    return { id, created: false };
  }
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType: 'user',
    actorId: actor.userId,
    action,
    outcome: 'success',
    targetType: 'knowledge_document',
    targetId: created,
    correlationId,
  });
  return { id: created, created: true };
}

/** Add one draft. A document with the same title and body returns the existing id. */
export async function addKnowledgeDocument(pool: Pool, access: Access, raw: KnowledgeDocumentInput): Promise<string> {
  const input = parseDocument(raw);
  return withWorkspace(pool, access, async (tx, actor) => {
    requireKnowledgeManager(actor);
    return (await insertDocument(tx, actor, input, access.correlationId)).id;
  });
}

/**
 * Import up to KNOWLEDGE_IMPORT_MAX drafts in one transaction: every document is validated first,
 * and one invalid document stores none. Repeats (inside the batch or already stored) return the
 * existing id and are counted, not stored twice. Drafts are not read by assistants until approved.
 */
export async function importKnowledgeDocuments(
  pool: Pool,
  access: Access,
  raw: readonly KnowledgeDocumentInput[],
): Promise<{ ids: string[]; created: number; existing: number }> {
  const batch: readonly KnowledgeDocumentInput[] = raw;
  if (!Array.isArray(raw) || batch.length === 0 || batch.length > KNOWLEDGE_IMPORT_MAX) {
    throw validation('invalid_batch', `a batch holds 1 to ${KNOWLEDGE_IMPORT_MAX} documents`);
  }
  const inputs = batch.map((doc, i) => parseDocument(doc, i));
  return withWorkspace(pool, access, async (tx, actor) => {
    requireKnowledgeManager(actor);
    const ids: string[] = [];
    let created = 0;
    for (const input of inputs) {
      const result = await insertDocument(tx, actor, input, access.correlationId);
      ids.push(result.id);
      if (result.created) created++;
    }
    return { ids, created, existing: ids.length - created };
  });
}

const LessonInput = z
  .object({
    question: z.string().trim().min(1).max(200),
    lesson: z.string().trim().min(1).max(4000),
    outcome: z.enum(['success', 'failure']),
  })
  .strict();
export type KnowledgeLessonInput = z.input<typeof LessonInput>;

/**
 * Turn feedback into a lesson (FI-0089): any active member may propose one. It is stored as a
 * staff-only DRAFT, so no assistant reads it until staff who configure operations approve it.
 */
export async function proposeKnowledgeLesson(pool: Pool, access: Access, raw: KnowledgeLessonInput): Promise<string> {
  const parsed = LessonInput.safeParse(raw);
  if (!parsed.success) throw validation('invalid_lesson', parsed.error.issues[0]?.message ?? 'invalid lesson');
  const lesson = parsed.data;
  const input = parseDocument({
    title: lesson.question,
    body: lesson.lesson,
    audience: 'staff',
    sourceRef: `lesson:${lesson.outcome}`,
    license: 'internal',
  });
  return withWorkspace(pool, access, async (tx, actor) => {
    if (actor.kind !== 'member') throw forbidden('permission_denied', 'only members propose lessons');
    return (await insertDocument(tx, actor, input, access.correlationId, 'knowledge.lesson_proposed')).id;
  });
}

export async function setKnowledgeStatus(
  pool: Pool,
  access: Access,
  input: { documentId: string; status: 'approved' | 'rejected' | 'retired' },
): Promise<void> {
  if (!['approved', 'rejected', 'retired'].includes(input.status)) {
    throw validation('invalid_status', 'status must be approved, rejected or retired');
  }
  await withWorkspace(pool, access, async (tx, actor) => {
    requireKnowledgeManager(actor);
    const { rowCount } = await tx.query(
      `UPDATE app.knowledge_documents
          SET status = $3, approved_by = CASE WHEN $3 = 'approved' THEN $4::uuid ELSE approved_by END,
              approved_at = CASE WHEN $3 = 'approved' THEN now() ELSE approved_at END,
              version = version + 1, updated_at = now()
        WHERE workspace_id = $1 AND id = $2
          -- Only drafts can be rejected; rejected and retired documents are final.
          AND (status = 'draft' OR (status = 'approved' AND $3 <> 'rejected'))`,
      [actor.workspaceId, input.documentId, input.status, actor.userId],
    );
    if (rowCount !== 1) throw conflict('document_not_changeable', 'document not found, rejected or retired');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: `knowledge.document_${input.status}`,
      outcome: 'success',
      targetType: 'knowledge_document',
      targetId: input.documentId,
      correlationId: access.correlationId,
    });
  });
}

export interface RetrievedDocument {
  id: string;
  title: string;
  body: string;
  sourceRef: string;
  contentSha256: string;
}

/** Words only: no tsquery operators from user text. */
export function searchTerms(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].slice(0, 12);
}

/**
 * Retrieve approved knowledge for one workspace and audience. `staff` profiles may read both
 * audiences; `customers` profiles only customer-facing documents. Runs in the caller's workspace
 * transaction (RLS context already set by `withWorkspace`).
 */
export async function retrieveKnowledge(
  tx: Tx,
  workspaceId: string,
  audience: 'customers' | 'staff',
  query: string,
  limit = 3,
): Promise<RetrievedDocument[]> {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const tsquery = terms.join(' | ');
  const { rows } = await tx.query<{
    id: string;
    title: string;
    body: string;
    source_ref: string;
    content_sha256: string;
  }>(
    `SELECT id, title, body, source_ref, content_sha256
       FROM app.knowledge_documents
      WHERE workspace_id = $1
        AND status = 'approved'
        AND (audience = 'customers' OR $2 = 'staff')
        AND (retain_until IS NULL OR retain_until > now())
        AND search @@ to_tsquery('simple', $3)
      ORDER BY ts_rank(search, to_tsquery('simple', $3)) DESC, id
      LIMIT $4`,
    [workspaceId, audience, tsquery, Math.min(Math.max(limit, 1), 5)],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    sourceRef: r.source_ref,
    contentSha256: r.content_sha256,
  }));
}
