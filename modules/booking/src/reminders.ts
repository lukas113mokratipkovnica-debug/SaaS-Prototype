import { randomUUID } from 'node:crypto';
import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';
import type { EventHandler, OutboxEvent } from '@saas/events';

/**
 * Reminder delivery (#15), run by the worker process as role app_worker, after the booking
 * transaction committed. Delivery is at least once:
 *   1. claim due reminders with a lease and a fencing token (FOR UPDATE SKIP LOCKED, so parallel
 *      workers never take the same row);
 *   2. per reminder, in that reminder's workspace context, deliver through a ReminderChannel and
 *      mark it sent in the same transaction, fenced by the claim token (a stale worker whose lease
 *      expired, or a reminder rescheduled meanwhile, cannot mark it sent);
 *   3. on failure, count the attempt and back off; after maxAttempts the reminder is `failed`
 *      (visible to staff) instead of being retried forever.
 *
 * The only channel implemented is in-app (app.notifications), deduplicated per
 * (recipient, source_key). External channels (email, SMS, WhatsApp) have no adapter: nothing is
 * pretended to be sent.
 */
export interface DueReminder {
  tenantId: string;
  workspaceId: string;
  id: string;
  bookingId: string;
  recipientUserId: string;
  dueAt: string;
  attempts: number;
  claimToken: string;
}

export interface ReminderChannel {
  readonly name: string;
  /** Deliver inside the workspace transaction. Throw to signal failure. */
  deliver(tx: Tx, reminder: DueReminder): Promise<void>;
}

/** In-app notification channel (real delivery into the recipient's inbox). */
export const inAppReminderChannel: ReminderChannel = {
  name: 'in_app',
  async deliver(tx, r) {
    await tx.query(
      `INSERT INTO app.notifications (tenant_id, workspace_id, id, recipient_user_id, kind, source_key, payload)
       VALUES ($1, $2, $3, $4, 'booking.reminder', $5, $6)
       ON CONFLICT (workspace_id, recipient_user_id, source_key) DO NOTHING`,
      [
        r.tenantId,
        r.workspaceId,
        randomUUID(),
        r.recipientUserId,
        `reminder:${r.id}:${r.dueAt}`,
        JSON.stringify({ bookingId: r.bookingId, dueAt: r.dueAt }),
      ],
    );
  },
};

export interface ReminderPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  leaseMs: number;
}

export const DEFAULT_REMINDER_POLICY: ReminderPolicy = {
  maxAttempts: 5,
  baseDelayMs: 30_000,
  maxDelayMs: 3_600_000,
  leaseMs: 60_000,
};

export async function claimDueReminders(
  workerPool: Pool,
  limit: number,
  policy: ReminderPolicy = DEFAULT_REMINDER_POLICY,
): Promise<DueReminder[]> {
  const token = randomUUID();
  return withContext(workerPool, {}, async (tx) => {
    const { rows } = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      booking_id: string;
      recipient_user_id: string;
      due_at: Date;
      attempts: number;
    }>(
      `UPDATE app.booking_reminders r
          SET claimed_until = now() + make_interval(secs => $2::double precision / 1000), claim_token = $3, updated_at = now()
        WHERE (r.workspace_id, r.id) IN (
          SELECT workspace_id, id FROM app.booking_reminders
           WHERE status = 'scheduled' AND due_at <= now() AND (claimed_until IS NULL OR claimed_until < now())
           ORDER BY due_at, id LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING r.tenant_id, r.workspace_id, r.id, r.booking_id, r.recipient_user_id, r.due_at, r.attempts`,
      [Math.min(Math.max(limit, 1), 500), policy.leaseMs, token],
    );
    return rows.map((r) => ({
      tenantId: r.tenant_id,
      workspaceId: r.workspace_id,
      id: r.id,
      bookingId: r.booking_id,
      recipientUserId: r.recipient_user_id,
      dueAt: r.due_at.toISOString(),
      attempts: r.attempts,
      claimToken: token,
    }));
  });
}

export function reminderBackoffMs(attempts: number, policy: ReminderPolicy = DEFAULT_REMINDER_POLICY): number {
  return Math.min(policy.baseDelayMs * 2 ** Math.max(attempts - 1, 0), policy.maxDelayMs);
}

export interface ReminderRunResult {
  sent: number;
  retried: number;
  failed: number;
  /** Claims that were no longer valid (rescheduled, cancelled or lease lost). */
  stale: number;
}

class StaleClaimError extends Error {}

export async function deliverDueReminders(
  workerPool: Pool,
  channel: ReminderChannel,
  options: { limit?: number; policy?: ReminderPolicy } = {},
): Promise<ReminderRunResult> {
  const policy = options.policy ?? DEFAULT_REMINDER_POLICY;
  const due = await claimDueReminders(workerPool, options.limit ?? 50, policy);
  return deliverClaimed(workerPool, channel, due, policy);
}

/** Deliver reminders claimed by claimDueReminders (separate so lease loss can be tested). */
export async function deliverClaimed(
  workerPool: Pool,
  channel: ReminderChannel,
  due: readonly DueReminder[],
  policy: ReminderPolicy = DEFAULT_REMINDER_POLICY,
): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { sent: 0, retried: 0, failed: 0, stale: 0 };
  for (const r of due) {
    try {
      await withContext(workerPool, { tenantId: r.tenantId, workspaceId: r.workspaceId }, async (tx) => {
        await channel.deliver(tx, r);
        const marked = await tx.query(
          `UPDATE app.booking_reminders SET status = 'sent', sent_at = now(), claim_token = NULL, claimed_until = NULL,
                  attempts = attempts + 1, last_error = NULL, updated_at = now()
            WHERE workspace_id = $1 AND id = $2 AND claim_token = $3 AND status = 'scheduled' AND claimed_until > now()`,
          [r.workspaceId, r.id, r.claimToken],
        );
        if (marked.rowCount !== 1) throw new StaleClaimError();
      });
      result.sent++;
    } catch (error) {
      if (error instanceof StaleClaimError) {
        result.stale++;
        continue;
      }
      const attempts = r.attempts + 1;
      const giveUp = attempts >= policy.maxAttempts;
      // Only a short, non-sensitive error class is stored, never a message that may contain data.
      const lastError = `${channel.name}: ${error instanceof Error ? error.name : 'error'}`.slice(0, 500);
      const updated = await withContext(workerPool, {}, (tx) =>
        tx.query(
          `UPDATE app.booking_reminders
              SET attempts = $4, status = CASE WHEN $5::boolean THEN 'failed' ELSE status END,
                  claimed_until = CASE WHEN $5::boolean THEN NULL ELSE now() + make_interval(secs => $6::double precision / 1000) END,
                  claim_token = NULL, last_error = $7, updated_at = now()
            WHERE workspace_id = $1 AND id = $2 AND claim_token = $3 AND status = 'scheduled'`,
          [r.workspaceId, r.id, r.claimToken, attempts, giveUp, reminderBackoffMs(attempts, policy), lastError],
        ),
      );
      if (updated.rowCount !== 1) result.stale++;
      else if (giveUp) result.failed++;
      else result.retried++;
    }
  }
  return result;
}

export interface ReminderStatusView {
  bookingId: string;
  status: 'scheduled' | 'sent' | 'failed' | 'cancelled';
  dueAt: string;
  attempts: number;
  lastError: string | null;
}

/** Staff view of reminder delivery for one booking (runtime role, workspace context). */
export async function reminderStatusFor(
  tx: Tx,
  workspaceId: string,
  bookingId: string,
): Promise<ReminderStatusView | null> {
  const { rows } = await tx.query<{
    booking_id: string;
    status: ReminderStatusView['status'];
    due_at: Date;
    attempts: number;
    last_error: string | null;
  }>(
    `SELECT booking_id, status, due_at, attempts, last_error FROM app.booking_reminders
      WHERE workspace_id = $1 AND booking_id = $2 AND kind = 'before_start'`,
    [workspaceId, bookingId],
  );
  const r = rows[0];
  return r
    ? {
        bookingId: r.booking_id,
        status: r.status,
        dueAt: r.due_at.toISOString(),
        attempts: r.attempts,
        lastError: r.last_error,
      }
    : null;
}

/**
 * Outbox handler for `customer.updated.v1`: when a customer withdraws reminder consent, cancel
 * their reminders that are still scheduled (security review L1). Runs as app_worker from the
 * outbox dispatcher (core/events `dispatchBatch`), after the profile change committed.
 *
 * - Scoped explicitly to the event's tenant and workspace (the worker policy on booking_reminders
 *   is cross-workspace by design) and to the customer's own login.
 * - Idempotent: only `scheduled` rows change, so a redelivered event changes nothing.
 * - Clearing the claim token fences a worker that is delivering the reminder right now.
 * - Giving consent back does not resurrect cancelled reminders; new bookings schedule new ones.
 */
export function cancelRemindersOnConsentWithdrawn(pool: Pool): EventHandler {
  return async (event: OutboxEvent) => {
    if (event.type !== 'customer.updated.v1') return;
    const userId = event.payload.userId;
    if (event.payload.reminderConsent !== false || typeof userId !== 'string') return;
    await withContext(pool, { tenantId: event.tenantId, workspaceId: event.workspaceId }, (tx) =>
      tx.query(
        `UPDATE app.booking_reminders
            SET status = 'cancelled', claim_token = NULL, claimed_until = NULL, updated_at = now()
          WHERE tenant_id = $1 AND workspace_id = $2 AND recipient_user_id = $3 AND status = 'scheduled'`,
        [event.tenantId, event.workspaceId, userId],
      ),
    );
  };
}
