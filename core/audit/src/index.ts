import { randomUUID } from 'node:crypto';
import { POLICY_VERSION } from '@saas/authorization';
import type { Tx } from '@saas/db';

/**
 * Append-only audit (workspace) and security (platform) events. The database rejects UPDATE,
 * DELETE and TRUNCATE on both tables, even for their owner. Metadata is small structured context:
 * never tokens, secrets or free-text personal data.
 */

export type ActorType = 'user' | 'service' | 'agent' | 'support' | 'system';
export type Outcome = 'success' | 'denied' | 'failure';

export interface AuditEvent {
  tenantId: string;
  workspaceId: string;
  actorType: ActorType;
  actorId: string | null;
  action: string;
  outcome: Outcome;
  targetType?: string;
  targetId?: string;
  correlationId: string;
  metadata?: Record<string, string | number | boolean | null>;
}

const ACTION = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;

export async function recordAudit(tx: Tx, event: AuditEvent): Promise<string> {
  if (!ACTION.test(event.action)) throw new Error('invalid audit action name');
  const id = randomUUID();
  await tx.query(
    `INSERT INTO app.audit_events (tenant_id, workspace_id, id, actor_type, actor_id, action, outcome,
       target_type, target_id, policy_version, correlation_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      event.tenantId,
      event.workspaceId,
      id,
      event.actorType,
      event.actorId,
      event.action,
      event.outcome,
      event.targetType ?? null,
      event.targetId ?? null,
      POLICY_VERSION,
      event.correlationId,
      JSON.stringify(event.metadata ?? {}),
    ],
  );
  return id;
}

export interface SecurityEvent {
  userId: string | null;
  eventType: string;
  outcome: Outcome;
  correlationId: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export async function recordSecurityEvent(tx: Tx, event: SecurityEvent): Promise<void> {
  if (!ACTION.test(event.eventType)) throw new Error('invalid security event type');
  await tx.query(
    `INSERT INTO app.security_events (id, user_id, event_type, outcome, correlation_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      randomUUID(),
      event.userId,
      event.eventType,
      event.outcome,
      event.correlationId,
      JSON.stringify(event.metadata ?? {}),
    ],
  );
}

export interface AuditRecord {
  id: string;
  occurredAt: string;
  actorType: ActorType;
  actorId: string | null;
  action: string;
  outcome: Outcome;
  targetType: string | null;
  targetId: string | null;
  policyVersion: string;
  correlationId: string;
  metadata: Record<string, unknown>;
}

export interface AuditPage {
  items: AuditRecord[];
  nextCursor: string | null;
}

interface AuditRow {
  id: string;
  occurred_at: Date;
  actor_type: ActorType;
  actor_id: string | null;
  action: string;
  outcome: Outcome;
  target_type: string | null;
  target_id: string | null;
  policy_version: string;
  correlation_id: string;
  metadata: Record<string, unknown>;
  cursor_at: string;
}

/** Full microsecond key (see core/tenancy listMembers): a millisecond Date would skip rows. */
function encodeCursor(occurredAt: string, id: string): string {
  return Buffer.from(JSON.stringify([occurredAt, id])).toString('base64url');
}

function decodeCursor(cursor: string): [string, string] | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      !Number.isNaN(Date.parse(value[0])) &&
      typeof value[1] === 'string' &&
      /^[0-9a-f-]{36}$/.test(value[1])
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // fall through
  }
  return null;
}

export class InvalidCursorError extends Error {
  constructor() {
    super('invalid cursor');
    this.name = 'InvalidCursorError';
  }
}

/** Newest first, keyset-paginated. RLS restricts rows to the transaction's workspace. */
export async function listAudit(tx: Tx, options: { limit: number; cursor?: string | undefined }): Promise<AuditPage> {
  const limit = Math.min(Math.max(options.limit, 1), 100);
  const after = options.cursor === undefined ? null : decodeCursor(options.cursor);
  if (options.cursor !== undefined && after === null) throw new InvalidCursorError();
  const { rows } = await tx.query<AuditRow>(
    `SELECT id, occurred_at, actor_type, actor_id, action, outcome, target_type, target_id, policy_version,
            correlation_id, metadata,
            to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM app.audit_events
      WHERE workspace_id = app.current_workspace_id()
        AND ($1::timestamptz IS NULL OR (occurred_at, id) < ($1::timestamptz, $2::uuid))
      ORDER BY occurred_at DESC, id DESC
      LIMIT $3`,
    [after?.[0] ?? null, after?.[1] ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map((r) => ({
      id: r.id,
      occurredAt: r.occurred_at.toISOString(),
      actorType: r.actor_type,
      actorId: r.actor_id,
      action: r.action,
      outcome: r.outcome,
      targetType: r.target_type,
      targetId: r.target_id,
      policyVersion: r.policy_version,
      correlationId: r.correlation_id,
      metadata: r.metadata,
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.cursor_at, last.id) : null,
  };
}
