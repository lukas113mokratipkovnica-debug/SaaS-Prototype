import { randomUUID } from 'node:crypto';
import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';

/**
 * Transactional outbox (ADR-0016). `enqueue` runs inside the business transaction. The worker
 * (role app_worker) claims due events with a lease, hands them to handlers and marks them
 * published, or reschedules them with capped exponential backoff and finally marks them dead.
 * Delivery is at least once; consumers deduplicate with `processOnce`.
 */

export interface NewEvent {
  tenantId: string;
  workspaceId: string;
  /** `<aggregate>.<verb>.v<n>`, e.g. `member.invited.v1`. */
  type: string;
  actorType: 'user' | 'service' | 'agent' | 'support' | 'system';
  actorId: string | null;
  correlationId: string;
  causationId?: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion?: number;
  payload: Record<string, unknown>;
}

const TYPE = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+\.v([1-9][0-9]*)$/;

export async function enqueue(tx: Tx, event: NewEvent): Promise<string> {
  const match = TYPE.exec(event.type);
  if (!match) throw new Error('invalid event type');
  const id = randomUUID();
  await tx.query(
    `INSERT INTO app.outbox_events (tenant_id, workspace_id, id, type, schema_version, actor_type, actor_id,
       correlation_id, causation_id, aggregate_type, aggregate_id, aggregate_version, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      event.tenantId,
      event.workspaceId,
      id,
      event.type,
      Number(match[2]),
      event.actorType,
      event.actorId,
      event.correlationId,
      event.causationId ?? null,
      event.aggregateType,
      event.aggregateId,
      event.aggregateVersion ?? null,
      JSON.stringify(event.payload),
    ],
  );
  return id;
}

export interface OutboxEvent {
  id: string;
  tenantId: string;
  workspaceId: string;
  type: string;
  schemaVersion: number;
  occurredAt: Date;
  actorType: string;
  actorId: string | null;
  correlationId: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  attempts: number;
  claimToken: string;
}

interface OutboxRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  type: string;
  schema_version: number;
  occurred_at: Date;
  actor_type: string;
  actor_id: string | null;
  correlation_id: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  attempts: number;
  claim_token: string;
}

export interface ClaimOptions {
  limit: number;
  leaseMs: number;
  /** Events that already used this many attempts are dead-lettered instead of claimed. */
  maxAttempts?: number;
}

/**
 * Claim up to `limit` due events for `leaseMs`. Concurrent workers never claim the same event
 * (SKIP LOCKED); an expired lease makes the event claimable again (crash recovery).
 */
export async function claimBatch(pool: Pool, options: ClaimOptions): Promise<OutboxEvent[]> {
  return (await claim(pool, options)).events;
}

/**
 * An event whose handler crashes or hangs the worker never reaches `markFailed`; only its lease
 * expires. Without a limit here it would be reclaimed forever (review finding L5), so an event that
 * used up its attempts is dead-lettered on the next claim instead of run again.
 */
async function claim(pool: Pool, options: ClaimOptions): Promise<{ events: OutboxEvent[]; exhausted: number }> {
  const token = randomUUID();
  const maxAttempts = options.maxAttempts ?? DEFAULT_RETRY.maxAttempts;
  return withContext(pool, {}, async (tx) => {
    // Bounded and SKIP LOCKED, like the claim itself, so concurrent workers never wait on each other
    // here (re-review finding N7). Every worker must use the same `maxAttempts` (DEFAULT_RETRY).
    const exhausted = await tx.query(
      `UPDATE app.outbox_events o
          SET status = 'dead', claimed_until = NULL, claim_token = NULL,
              last_error = coalesce(o.last_error, 'attempt limit reached: lease expired without a result')
        WHERE (o.workspace_id, o.id) IN (
              SELECT workspace_id, id FROM app.outbox_events
               WHERE status = 'pending' AND attempts >= $1 AND (claimed_until IS NULL OR claimed_until < now())
               ORDER BY available_at, id
               LIMIT $2
               FOR UPDATE SKIP LOCKED)`,
      [maxAttempts, options.limit],
    );
    const { rows } = await tx.query<OutboxRow>(
      `UPDATE app.outbox_events o
          SET claim_token = $1, claimed_until = now() + make_interval(secs => $2::double precision / 1000),
              attempts = o.attempts + 1
        WHERE (o.workspace_id, o.id) IN (
              SELECT workspace_id, id FROM app.outbox_events
               WHERE status = 'pending' AND available_at <= now() AND attempts < $4
                 AND (claimed_until IS NULL OR claimed_until < now())
               ORDER BY available_at, id
               LIMIT $3
               FOR UPDATE SKIP LOCKED)
        RETURNING o.id, o.tenant_id, o.workspace_id, o.type, o.schema_version, o.occurred_at, o.actor_type,
                  o.actor_id, o.correlation_id, o.aggregate_type, o.aggregate_id, o.payload, o.attempts,
                  o.claim_token`,
      [token, options.leaseMs, options.limit, maxAttempts],
    );
    const events = rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      workspaceId: r.workspace_id,
      type: r.type,
      schemaVersion: r.schema_version,
      occurredAt: r.occurred_at,
      actorType: r.actor_type,
      actorId: r.actor_id,
      correlationId: r.correlation_id,
      aggregateType: r.aggregate_type,
      aggregateId: r.aggregate_id,
      payload: r.payload,
      attempts: r.attempts,
      claimToken: r.claim_token,
    }));
    return { events, exhausted: exhausted.rowCount ?? 0 };
  });
}

/** Mark a claimed event published. Returns false if the lease was lost to another worker. */
export async function markPublished(pool: Pool, event: OutboxEvent): Promise<boolean> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query(
      `UPDATE app.outbox_events
          SET status = 'published', published_at = now(), claimed_until = NULL, claim_token = NULL, last_error = NULL
        WHERE workspace_id = $1 AND id = $2 AND claim_token = $3 AND status = 'pending'`,
      [event.workspaceId, event.id, event.claimToken],
    );
    return r.rowCount === 1;
  });
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 8, baseDelayMs: 1_000, maxDelayMs: 300_000 };

export function backoffMs(attempts: number, policy: RetryPolicy = DEFAULT_RETRY): number {
  return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.max(0, attempts - 1));
}

/** Reschedule a failed event, or mark it dead after `maxAttempts`. Error text is truncated, never secret-bearing. */
export async function markFailed(
  pool: Pool,
  event: OutboxEvent,
  errorMessage: string,
  policy: RetryPolicy = DEFAULT_RETRY,
): Promise<'retry' | 'dead' | 'lost'> {
  const dead = event.attempts >= policy.maxAttempts;
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query(
      `UPDATE app.outbox_events
          SET status = $4, available_at = now() + make_interval(secs => $5::double precision / 1000),
              claimed_until = NULL, claim_token = NULL, last_error = left($6, 1000)
        WHERE workspace_id = $1 AND id = $2 AND claim_token = $3 AND status = 'pending'`,
      [
        event.workspaceId,
        event.id,
        event.claimToken,
        dead ? 'dead' : 'pending',
        backoffMs(event.attempts, policy),
        errorMessage,
      ],
    );
    if (r.rowCount !== 1) return 'lost';
    return dead ? 'dead' : 'retry';
  });
}

export type EventHandler = (event: OutboxEvent) => Promise<void>;

export interface DispatchResult {
  claimed: number;
  published: number;
  retried: number;
  dead: number;
  lost: number;
}

/**
 * Claim one batch and deliver each event to the handlers registered for its type. An event with
 * no handler is published as delivered-to-nobody (nothing subscribes to it yet).
 */
export async function dispatchBatch(
  pool: Pool,
  handlers: ReadonlyMap<string, readonly EventHandler[]>,
  options: { limit?: number; leaseMs?: number; retry?: RetryPolicy } = {},
): Promise<DispatchResult> {
  const { events, exhausted } = await claim(pool, {
    limit: options.limit ?? 50,
    leaseMs: options.leaseMs ?? 30_000,
    maxAttempts: (options.retry ?? DEFAULT_RETRY).maxAttempts,
  });
  const result: DispatchResult = { claimed: events.length, published: 0, retried: 0, dead: exhausted, lost: 0 };
  for (const event of events) {
    try {
      for (const handler of handlers.get(event.type) ?? []) await handler(event);
      if (await markPublished(pool, event)) result.published += 1;
      else result.lost += 1;
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : 'handler failed';
      const outcome = await markFailed(pool, event, message, options.retry);
      if (outcome === 'retry') result.retried += 1;
      else if (outcome === 'dead') result.dead += 1;
      else result.lost += 1;
    }
  }
  return result;
}

/**
 * Run a consumer's effect at most once per (consumer, event), in one transaction with the
 * dedup record and in the event's workspace context. Returns false for a duplicate delivery.
 */
export async function processOnce(
  pool: Pool,
  consumer: string,
  event: Pick<OutboxEvent, 'id' | 'tenantId' | 'workspaceId'>,
  effect: (tx: Tx) => Promise<void>,
): Promise<boolean> {
  return withContext(pool, { tenantId: event.tenantId, workspaceId: event.workspaceId }, async (tx) => {
    const r = await tx.query(
      `INSERT INTO app.processed_events (tenant_id, workspace_id, consumer, event_id)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [event.tenantId, event.workspaceId, consumer, event.id],
    );
    if (r.rowCount !== 1) return false;
    await effect(tx);
    return true;
  });
}
