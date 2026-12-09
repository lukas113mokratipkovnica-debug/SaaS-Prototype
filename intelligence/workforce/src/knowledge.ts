import { createHash, randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { Pool, Tx } from '@saas/db';
import { conflict, forbidden, hasModulePermission, validation } from '@saas/module-kernel';
import { LANGUAGES } from '@saas/intel-gateway';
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
    retainDays: z.number().int().min(1).max(3650).nullable().default(null),
  })
  .strict();
export type KnowledgeDocumentInput = z.input<typeof DocumentInput>;

type Access = { userId: string; workspaceId: string; correlationId: string };

export async function addKnowledgeDocument(pool: Pool, access: Access, raw: KnowledgeDocumentInput): Promise<string> {
  const parsed = DocumentInput.safeParse(raw);
  if (!parsed.success) throw validation('invalid_document', parsed.error.issues[0]?.message ?? 'invalid document');
  const input = parsed.data;
  return withWorkspace(pool, access, async (tx, actor) => {
    if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
      throw forbidden('permission_denied', 'only staff who configure operations manage knowledge');
    }
    const id = randomUUID();
    const sha = createHash('sha256').update(`${input.title}\n${input.body}`).digest('hex');
    await tx.query(
      `INSERT INTO app.knowledge_documents (tenant_id, workspace_id, id, title, body, locale, audience, status,
         source_ref, content_sha256, created_by, retain_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',$8,$9,$10, CASE WHEN $11::int IS NULL THEN NULL ELSE now() + make_interval(days => $11::int) END)`,
      [
        actor.tenantId,
        actor.workspaceId,
        id,
        input.title,
        input.body,
        input.locale,
        input.audience,
        input.sourceRef,
        sha,
        actor.userId,
        input.retainDays,
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'knowledge.document_added',
      outcome: 'success',
      targetType: 'knowledge_document',
      targetId: id,
      correlationId: access.correlationId,
    });
    return id;
  });
}

export async function setKnowledgeStatus(
  pool: Pool,
  access: Access,
  input: { documentId: string; status: 'approved' | 'retired' },
): Promise<void> {
  await withWorkspace(pool, access, async (tx, actor) => {
    if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
      throw forbidden('permission_denied', 'only staff who configure operations manage knowledge');
    }
    const { rowCount } = await tx.query(
      `UPDATE app.knowledge_documents
          SET status = $3, approved_by = CASE WHEN $3 = 'approved' THEN $4::uuid ELSE approved_by END,
              approved_at = CASE WHEN $3 = 'approved' THEN now() ELSE approved_at END,
              version = version + 1, updated_at = now()
        WHERE workspace_id = $1 AND id = $2 AND status <> 'retired'`,
      [actor.workspaceId, input.documentId, input.status, actor.userId],
    );
    if (rowCount !== 1) throw conflict('document_not_changeable', 'document not found or retired');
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
