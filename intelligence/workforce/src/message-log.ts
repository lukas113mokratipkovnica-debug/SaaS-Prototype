import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import { forbidden, validation } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import type { Access, WorkforceEnv } from './runtime.js';

/**
 * AI message log (FI-0067, FI-0068): the full text of every message an assistant sends to a model
 * and every answer it gets back. Kept for two years, readable only by workspace owners and
 * managers, append-only except a one-time redaction for an erasure request. Rows are written in
 * the same transaction as the usage ledger entry of the same model call.
 */
export const MESSAGE_LOG_RETENTION_DAYS = 730;
export const MESSAGE_LOG_MAX_CHARS = 65_536;
const READ_LIMIT_MAX = 200;

export interface MessageLogEntry {
  role: 'system' | 'user' | 'assistant';
  content: string;
  /** The model that wrote an `assistant` entry; null for messages sent to the model. */
  modelId: string | null;
}

export interface MessageLogScope {
  tenantId: string;
  workspaceId: string;
  taskId: string;
  profileId: string;
}

/** Append entries from sequence number `nextSeq`; returns the next free sequence number. */
export async function appendMessageLog(
  tx: Tx,
  scope: MessageLogScope,
  entries: readonly MessageLogEntry[],
  nextSeq: number,
): Promise<number> {
  let seq = nextSeq;
  for (const entry of entries) {
    const truncated = entry.content.length > MESSAGE_LOG_MAX_CHARS;
    await tx.query(
      `INSERT INTO app.ai_message_log (tenant_id, workspace_id, id, task_id, profile_id, seq, role, model_id, content,
         truncated, retain_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, clock_timestamp() + make_interval(days => $11))`,
      [
        scope.tenantId,
        scope.workspaceId,
        randomUUID(),
        scope.taskId,
        scope.profileId,
        seq,
        entry.role,
        entry.modelId,
        truncated ? entry.content.slice(0, MESSAGE_LOG_MAX_CHARS) : entry.content,
        truncated,
        MESSAGE_LOG_RETENTION_DAYS,
      ],
    );
    seq++;
  }
  return seq;
}

/** Next free sequence number of a task's log (a resumed task continues where it stopped). */
export async function nextMessageLogSeq(tx: Tx, workspaceId: string, taskId: string): Promise<number> {
  const { rows } = await tx.query<{ seq: number | null }>(
    `SELECT max(seq) AS seq FROM app.ai_message_log WHERE workspace_id = $1 AND task_id = $2`,
    [workspaceId, taskId],
  );
  return (rows[0]?.seq ?? 0) + 1;
}

export interface MessageLogRow {
  id: string;
  taskId: string;
  profileId: string;
  seq: number;
  role: string;
  modelId: string | null;
  content: string;
  truncated: boolean;
  redacted: boolean;
  createdAt: Date;
}

function requireLogReader(actor: WorkspaceActor): void {
  const reader = actor.kind === 'member' && (actor.role === 'owner' || actor.role === 'manager');
  if (!reader)
    throw forbidden('message_log_forbidden', 'only workspace owners and managers can read the AI message log');
}

/** Newest first. Owners and managers only; the workspace comes from the verified membership. */
export async function listMessageLog(
  env: WorkforceEnv,
  access: Access,
  query: { taskId?: string; limit?: number } = {},
): Promise<MessageLogRow[]> {
  const limit = query.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > READ_LIMIT_MAX) {
    throw validation('invalid_limit', `limit must be an integer between 1 and ${READ_LIMIT_MAX}`);
  }
  return withWorkspace(env.pool, access, async (tx, actor) => {
    requireLogReader(actor);
    const { rows } = await tx.query<{
      id: string;
      task_id: string;
      profile_id: string;
      seq: number;
      role: string;
      model_id: string | null;
      content: string;
      truncated: boolean;
      redacted_at: Date | null;
      created_at: Date;
    }>(
      `SELECT id, task_id, profile_id, seq, role, model_id, content, truncated, redacted_at, created_at
         FROM app.ai_message_log
        WHERE workspace_id = $1 AND ($2::uuid IS NULL OR task_id = $2::uuid)
        ORDER BY created_at DESC, seq DESC
        LIMIT $3`,
      [actor.workspaceId, query.taskId ?? null, limit],
    );
    return rows.map((r) => ({
      id: r.id,
      taskId: r.task_id,
      profileId: r.profile_id,
      seq: r.seq,
      role: r.role,
      modelId: r.model_id,
      content: r.content,
      truncated: r.truncated,
      redacted: r.redacted_at !== null,
      createdAt: r.created_at,
    }));
  });
}

/** Erase the text of one task's log (erasure request). Owners and managers only; audited. */
export async function redactMessageLog(env: WorkforceEnv, access: Access, taskId: string): Promise<number> {
  return withWorkspace(env.pool, access, async (tx, actor) => {
    requireLogReader(actor);
    const result = await tx.query(
      `UPDATE app.ai_message_log SET content = '', redacted_at = clock_timestamp()
        WHERE workspace_id = $1 AND task_id = $2 AND redacted_at IS NULL`,
      [actor.workspaceId, taskId],
    );
    const count = result.rowCount ?? 0;
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'ai_message_log.redacted',
      outcome: 'success',
      targetType: 'agent_task',
      targetId: taskId,
      correlationId: access.correlationId,
      metadata: { messages: String(count) },
    });
    return count;
  });
}
