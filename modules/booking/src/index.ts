import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import { lockItemsForSale, readItems } from '@saas/mod-catalog';
import type { CustomerProfile } from '@saas/mod-customer-profiles';
import { findProfileForUser, getProfileById, resolveCustomerFor } from '@saas/mod-customer-profiles';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  fromBigint,
  hasModulePermission,
  loadSettings,
  notFound,
  oneOf,
  recordEffect,
  requireAnyPermission,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';
import type { SlotProblem } from './slots.js';
import { CANDIDATES_SQL, CHECK_ONE_SQL } from './slots.js';

export * from './reminders.js';
export type { SlotProblem } from './slots.js';

/**
 * Reservations (#14) with Calendar availability (#13) and Reminders (#15): Workflow B,
 * appointment to confirmation. Single source of truth for bookings and their reminders.
 */
export const MODULE_ID = 'mod.reservations';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Reservations, calendar availability and reminders',
  kind: 'horizontal',
  dependsOn: ['mod.digital-catalogue', 'mod.customer-profiles'],
  permissions: ['bookings.read', 'bookings.manage', 'bookings.book_own', 'bookings.read_own', 'customers.notes'],
  ownsTables: ['app.bookable_resources', 'app.bookings', 'app.booking_notes', 'app.booking_reminders'],
  emits: [
    'resource.created.v1',
    'booking.confirmed.v1',
    'booking.rescheduled.v1',
    'booking.cancelled.v1',
    'booking.closed.v1',
  ],
  blockedOn: [
    'F2 module registry/entitlements (EntitlementGate adapter)',
    'F1 apps/api routes and apps/worker process (reminder delivery loop)',
    'External reminder channels (email/SMS/WhatsApp): no adapter; in-app only',
  ],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type BookingStatus = 'confirmed' | 'cancelled' | 'completed' | 'no_show';

export interface BookingView {
  id: string;
  resourceId: string;
  serviceId: string;
  customerId: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  priceMinor: number;
  currency: string;
  customerNote: string | null;
  cancelReason: string | null;
  version: number;
}

interface BookingRow {
  id: string;
  resource_id: string;
  service_id: string;
  customer_id: string;
  starts_at: Date;
  ends_at: Date;
  status: BookingStatus;
  price_minor: string;
  currency: string;
  customer_note: string | null;
  cancel_reason: string | null;
  version: number;
}

const COLUMNS = `id, resource_id, service_id, customer_id, starts_at, ends_at, status, price_minor, currency,
  customer_note, cancel_reason, version`;

function toView(r: BookingRow): BookingView {
  return {
    id: r.id,
    resourceId: r.resource_id,
    serviceId: r.service_id,
    customerId: r.customer_id,
    startsAt: r.starts_at.toISOString(),
    endsAt: r.ends_at.toISOString(),
    status: r.status,
    priceMinor: fromBigint(r.price_minor),
    currency: r.currency,
    customerNote: r.customer_note,
    cancelReason: r.cancel_reason,
    version: r.version,
  };
}

function parseInstant(value: string, field: string): Date {
  // Require an explicit offset or Z: a bare local time is ambiguous across time zones.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw validation('invalid_instant', `${field} must be an ISO 8601 instant with offset`);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw validation('invalid_instant', `${field} is not a valid instant`);
  return d;
}

const PROBLEM_MESSAGES: Record<SlotProblem, string> = {
  outside_hours: 'the requested time is outside bookable hours or not on the slot grid',
  too_soon: 'the requested time is too soon',
  too_far: 'the requested time is too far ahead',
  taken: 'the requested time is no longer available',
};

async function checkSlot(
  tx: Tx,
  workspaceId: string,
  resourceId: string,
  durationMinutes: number,
  now: Date,
  startsAt: Date,
  ignoreBookingId: string | null,
): Promise<void> {
  const { rows } = await tx.query<{ problem: SlotProblem | null }>(CHECK_ONE_SQL, [
    workspaceId,
    resourceId,
    durationMinutes,
    now.toISOString(),
    ignoreBookingId,
    startsAt.toISOString(),
  ]);
  const row = rows[0];
  if (!row) throw validation('outside_hours', PROBLEM_MESSAGES.outside_hours);
  const problem = row.problem;
  if (problem !== null) {
    throw problem === 'taken'
      ? conflict('slot_taken', PROBLEM_MESSAGES.taken)
      : validation(problem, PROBLEM_MESSAGES[problem]);
  }
}

async function lockResource(tx: Tx, workspaceId: string, resourceId: string): Promise<void> {
  const { rows } = await tx.query<{ active: boolean }>(
    `SELECT active FROM app.bookable_resources WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, resourceId],
  );
  if (!rows[0]?.active) throw notFound('resource');
}

async function loadService(tx: Tx, workspaceId: string, serviceId: string, currency: string) {
  const item = (await lockItemsForSale(tx, workspaceId, [serviceId])).get(serviceId);
  if (!item || !item.active || item.kind !== 'service' || item.durationMinutes === null) throw notFound('service');
  if (item.currency !== currency)
    throw conflict('currency_mismatch', 'service currency differs from workspace currency');
  return { ...item, durationMinutes: item.durationMinutes };
}

function isExclusionViolation(error: unknown): boolean {
  const e = error as { code?: string; constraint?: string };
  return e.code === '23P01' && e.constraint === 'bookings_no_overlap';
}

// ---- Reminder scheduling (same transaction as the booking change) -------------------------------

async function scheduleReminder(
  tx: Tx,
  actor: WorkspaceActor,
  bookingId: string,
  customer: CustomerProfile,
  startsAt: Date,
  leadMinutes: number,
  now: Date,
): Promise<void> {
  const dueAt = new Date(startsAt.getTime() - leadMinutes * 60_000);
  const eligible = customer.userId !== null && customer.reminderConsent && dueAt.getTime() > now.getTime();
  if (!eligible) {
    await tx.query(
      `UPDATE app.booking_reminders SET status = 'cancelled', claim_token = NULL, claimed_until = NULL, updated_at = now()
        WHERE workspace_id = $1 AND booking_id = $2 AND status = 'scheduled'`,
      [actor.workspaceId, bookingId],
    );
    return;
  }
  await tx.query(
    `INSERT INTO app.booking_reminders (tenant_id, workspace_id, id, booking_id, kind, recipient_user_id, due_at, status)
     VALUES ($1, $2, $3, $4, 'before_start', $5, $6, 'scheduled')
     ON CONFLICT (workspace_id, booking_id, kind) DO UPDATE
       SET due_at = EXCLUDED.due_at, status = 'scheduled', attempts = 0, sent_at = NULL, last_error = NULL,
           claim_token = NULL, claimed_until = NULL, updated_at = now()`,
    [actor.tenantId, actor.workspaceId, randomUUID(), bookingId, customer.userId, dueAt.toISOString()],
  );
}

// ---- Resources ---------------------------------------------------------------------------------

export async function createResource(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { name: string; kind: 'staff' | 'room' | 'equipment' | 'table' | 'other' },
  meta: CommandMeta,
) {
  requirePermission(actor, 'operations.configure');
  if (input.name.trim().length < 1 || input.name.length > 200)
    throw validation('invalid_name', 'name must be 1-200 characters');
  if (!['staff', 'room', 'equipment', 'table', 'other'].includes(input.kind))
    throw validation('invalid_kind', 'unknown resource kind');
  return runCommand(deps, actor, 'bookings.create_resource', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const id = randomUUID();
    await tx.query(
      `INSERT INTO app.bookable_resources (tenant_id, workspace_id, id, name, kind) VALUES ($1, $2, $3, $4, $5)`,
      [actor.tenantId, actor.workspaceId, id, input.name.trim(), input.kind],
    );
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'resource.created',
      targetType: 'resource',
      targetId: id,
      eventType: 'resource.created.v1',
      aggregateVersion: 1,
      payload: { resourceId: id, kind: input.kind },
    });
    return { status: 201, body: { id, name: input.name.trim(), kind: input.kind, active: true } };
  });
}

export async function listResources(deps: ModuleDeps, actor: WorkspaceActor) {
  requireAnyPermission(actor, ['bookings.read', 'bookings.book_own']);
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{ id: string; name: string; kind: string; active: boolean }>(
      `SELECT id, name, kind, active FROM app.bookable_resources WHERE workspace_id = $1 AND active ORDER BY name, id`,
      [actor.workspaceId],
    );
    return rows;
  });
}

// ---- Availability ------------------------------------------------------------------------------

export interface Slot {
  startsAt: string;
  endsAt: string;
}

/** Free slots for one service on one resource on a local calendar date (YYYY-MM-DD, workspace zone). */
export async function getAvailability(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { resourceId: string; serviceId: string; localDate: string },
): Promise<Slot[]> {
  requireAnyPermission(actor, ['bookings.read', 'bookings.book_own']);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.localDate)) throw validation('invalid_date', 'localDate must be YYYY-MM-DD');
  if (!UUID.test(input.resourceId) || !UUID.test(input.serviceId)) throw notFound('resource');
  const now = deps.now?.() ?? new Date();
  return runQuery(deps, actor, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const settings = await loadSettings(tx, actor.workspaceId);
    await lockResource(tx, actor.workspaceId, input.resourceId);
    const service = (await readItems(tx, actor.workspaceId, [input.serviceId])).get(input.serviceId);
    if (!service?.active || service.durationMinutes === null || service.currency !== settings.currency)
      throw notFound('service');
    const { rows } = await tx.query<{ starts_at: Date; ends_at: Date; problem: SlotProblem | null }>(CANDIDATES_SQL, [
      actor.workspaceId,
      input.resourceId,
      service.durationMinutes,
      now.toISOString(),
      null,
      input.localDate,
    ]);
    return rows
      .filter((r) => r.problem === null)
      .map((r) => ({ startsAt: r.starts_at.toISOString(), endsAt: r.ends_at.toISOString() }));
  });
}

// ---- Book --------------------------------------------------------------------------------------

export interface BookInput {
  resourceId: string;
  serviceId: string;
  startsAt: string;
  /** Required for staff bookings; customers always book for themselves. */
  customerId?: string;
  note?: string | null;
}

export async function book(deps: ModuleDeps, actor: WorkspaceActor, input: BookInput, meta: CommandMeta) {
  requireAnyPermission(actor, ['bookings.manage', 'bookings.book_own']);
  if (!UUID.test(input.resourceId)) throw notFound('resource');
  if (!UUID.test(input.serviceId)) throw notFound('service');
  const startsAt = parseInstant(input.startsAt, 'startsAt');
  if (input.note != null && input.note.length > 1000)
    throw validation('invalid_note', 'note is at most 1000 characters');
  const now = deps.now?.() ?? new Date();
  return runCommand(deps, actor, 'bookings.book', meta, input, async (tx) => {
    for (const id of [MODULE_ID, 'mod.digital-catalogue'])
      await requireEntitlement(deps.entitlements, tx, actor.workspaceId, id);
    const settings = await loadSettings(tx, actor.workspaceId);
    const { profile } = await resolveCustomerFor(tx, actor, input.customerId, {
      own: 'bookings.book_own',
      staff: 'bookings.manage',
    });
    await lockResource(tx, actor.workspaceId, input.resourceId);
    const service = await loadService(tx, actor.workspaceId, input.serviceId, settings.currency);
    await checkSlot(tx, actor.workspaceId, input.resourceId, service.durationMinutes, now, startsAt, null);
    const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);
    const id = randomUUID();
    try {
      // A savepoint isolates the constraint violation so the error can be mapped cleanly.
      await tx.query('SAVEPOINT book');
      await tx.query(
        `INSERT INTO app.bookings (tenant_id, workspace_id, id, resource_id, service_id, customer_id, starts_at, ends_at,
           status, price_minor, currency, customer_note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9, $10, $11, $12)`,
        [
          actor.tenantId,
          actor.workspaceId,
          id,
          input.resourceId,
          service.id,
          profile.id,
          startsAt.toISOString(),
          endsAt.toISOString(),
          service.priceMinor,
          service.currency,
          input.note ?? null,
          actor.userId,
        ],
      );
      await tx.query('RELEASE SAVEPOINT book');
    } catch (error) {
      if (isExclusionViolation(error)) throw conflict('slot_taken', PROBLEM_MESSAGES.taken);
      throw error;
    }
    await scheduleReminder(tx, actor, id, profile, startsAt, settings.reminderLeadMinutes, now);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'booking.confirmed',
      targetType: 'booking',
      targetId: id,
      eventType: 'booking.confirmed.v1',
      aggregateVersion: 1,
      payload: {
        bookingId: id,
        resourceId: input.resourceId,
        serviceId: service.id,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
    });
    const view = await readBooking(tx, actor.workspaceId, id);
    return { status: 201, body: view as BookingView };
  });
}

async function readBooking(tx: Tx, workspaceId: string, id: string, forUpdate = false): Promise<BookingView | null> {
  const { rows } = await tx.query<BookingRow>(
    `SELECT ${COLUMNS} FROM app.bookings WHERE workspace_id = $1 AND id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [workspaceId, id],
  );
  return rows[0] ? toView(rows[0]) : null;
}

/**
 * Load a booking the actor may change. Staff (bookings.manage) may change any; a customer only
 * their own (others are reported as not found). Returns who is acting.
 */
async function loadForChange(tx: Tx, actor: WorkspaceActor, bookingId: string, expectedVersion: number) {
  if (!UUID.test(bookingId)) throw notFound('booking');
  const booking = await readBooking(tx, actor.workspaceId, bookingId, true);
  if (!booking) throw notFound('booking');
  let party: 'staff' | 'customer' = 'staff';
  if (!hasModulePermission(actor, 'bookings.manage')) {
    requirePermission(actor, 'bookings.book_own');
    const own = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (own?.id !== booking.customerId) throw notFound('booking');
    party = 'customer';
  }
  if (booking.version !== expectedVersion) {
    throw conflict('version_conflict', 'the booking changed meanwhile; reload and retry', { version: booking.version });
  }
  return { booking, party };
}

function assertCustomerCutoff(
  party: 'staff' | 'customer',
  booking: BookingView,
  cutoffMinutes: number,
  now: Date,
): void {
  if (party !== 'customer') return;
  if (new Date(booking.startsAt).getTime() - now.getTime() < cutoffMinutes * 60_000) {
    throw conflict(
      'cutoff_passed',
      `changes are possible until ${cutoffMinutes} minutes before the start; please contact the business`,
    );
  }
}

// ---- Reschedule / cancel / close ---------------------------------------------------------------

export async function reschedule(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { bookingId: string; startsAt: string; expectedVersion: number },
  meta: CommandMeta,
) {
  requireAnyPermission(actor, ['bookings.manage', 'bookings.book_own']);
  const startsAt = parseInstant(input.startsAt, 'startsAt');
  const now = deps.now?.() ?? new Date();
  return runCommand(deps, actor, 'bookings.reschedule', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const settings = await loadSettings(tx, actor.workspaceId);
    const { booking, party } = await loadForChange(tx, actor, input.bookingId, input.expectedVersion);
    if (booking.status !== 'confirmed')
      throw conflict('not_reschedulable', `a ${booking.status} booking cannot be rescheduled`);
    assertCustomerCutoff(party, booking, settings.customerCancelCutoffMinutes, now);
    const duration = (new Date(booking.endsAt).getTime() - new Date(booking.startsAt).getTime()) / 60_000;
    await checkSlot(tx, actor.workspaceId, booking.resourceId, duration, now, startsAt, booking.id);
    const endsAt = new Date(startsAt.getTime() + duration * 60_000);
    let row: BookingRow;
    try {
      await tx.query('SAVEPOINT reschedule');
      const result = await tx.query<BookingRow>(
        `UPDATE app.bookings SET starts_at = $3, ends_at = $4, updated_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
        [actor.workspaceId, booking.id, startsAt.toISOString(), endsAt.toISOString()],
      );
      await tx.query('RELEASE SAVEPOINT reschedule');
      row = result.rows[0] as BookingRow;
    } catch (error) {
      if (isExclusionViolation(error)) throw conflict('slot_taken', PROBLEM_MESSAGES.taken);
      throw error;
    }
    const customer = await getProfileById(tx, actor.workspaceId, booking.customerId);
    if (customer) await scheduleReminder(tx, actor, booking.id, customer, startsAt, settings.reminderLeadMinutes, now);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'booking.rescheduled',
      targetType: 'booking',
      targetId: booking.id,
      eventType: 'booking.rescheduled.v1',
      aggregateVersion: row.version,
      payload: { bookingId: booking.id, from: booking.startsAt, to: startsAt.toISOString(), by: party },
    });
    return { status: 200, body: toView(row) };
  });
}

export async function cancelBooking(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { bookingId: string; expectedVersion: number; reason?: string | null },
  meta: CommandMeta,
) {
  requireAnyPermission(actor, ['bookings.manage', 'bookings.book_own']);
  if (input.reason != null && input.reason.length > 500)
    throw validation('invalid_reason', 'reason is at most 500 characters');
  const now = deps.now?.() ?? new Date();
  return runCommand(deps, actor, 'bookings.cancel', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const settings = await loadSettings(tx, actor.workspaceId);
    const { booking, party } = await loadForChange(tx, actor, input.bookingId, input.expectedVersion);
    if (booking.status !== 'confirmed')
      throw conflict('not_cancellable', `a ${booking.status} booking cannot be cancelled`);
    assertCustomerCutoff(party, booking, settings.customerCancelCutoffMinutes, now);
    // Cancelling releases the slot: the exclusion constraint only covers confirmed bookings.
    const { rows } = await tx.query<BookingRow>(
      `UPDATE app.bookings SET status = 'cancelled', cancelled_by = $3, cancel_reason = $4, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [actor.workspaceId, booking.id, actor.userId, input.reason ?? null],
    );
    await tx.query(
      `UPDATE app.booking_reminders SET status = 'cancelled', claim_token = NULL, claimed_until = NULL, updated_at = now()
        WHERE workspace_id = $1 AND booking_id = $2 AND status = 'scheduled'`,
      [actor.workspaceId, booking.id],
    );
    const row = rows[0] as BookingRow;
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'booking.cancelled',
      targetType: 'booking',
      targetId: booking.id,
      eventType: 'booking.cancelled.v1',
      aggregateVersion: row.version,
      payload: { bookingId: booking.id, by: party },
    });
    return { status: 200, body: toView(row) };
  });
}

/** Staff record the outcome after the appointment: completed or no_show. */
export async function closeBooking(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { bookingId: string; expectedVersion: number; outcome: 'completed' | 'no_show' },
  meta: CommandMeta,
) {
  requirePermission(actor, 'bookings.manage');
  if (!oneOf(input.outcome, ['completed', 'no_show']))
    throw validation('invalid_outcome', 'outcome must be completed or no_show');
  const now = deps.now?.() ?? new Date();
  return runCommand(deps, actor, 'bookings.close', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { booking } = await loadForChange(tx, actor, input.bookingId, input.expectedVersion);
    if (booking.status !== 'confirmed') throw conflict('not_closable', `a ${booking.status} booking cannot be closed`);
    if (new Date(booking.startsAt).getTime() > now.getTime())
      throw conflict('not_started', 'the appointment has not started yet');
    const { rows } = await tx.query<BookingRow>(
      `UPDATE app.bookings SET status = $3, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [actor.workspaceId, booking.id, input.outcome],
    );
    const row = rows[0] as BookingRow;
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'booking.closed',
      targetType: 'booking',
      targetId: booking.id,
      eventType: 'booking.closed.v1',
      aggregateVersion: row.version,
      payload: { bookingId: booking.id, outcome: input.outcome },
    });
    return { status: 200, body: toView(row) };
  });
}

// ---- Staff notes ---------------------------------------------------------------------------------

export async function addBookingNote(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { bookingId: string; visibility: 'internal' | 'private'; body: string },
  meta: CommandMeta,
) {
  requirePermission(actor, 'customers.notes');
  if (!oneOf(input.visibility, ['internal', 'private']))
    throw validation('invalid_visibility', 'visibility must be internal or private');
  if (input.body.trim().length < 1 || input.body.length > 4000)
    throw validation('invalid_body', 'note must be 1-4000 characters');
  return runCommand(deps, actor, 'bookings.add_note', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    if (!UUID.test(input.bookingId) || !(await readBooking(tx, actor.workspaceId, input.bookingId)))
      throw notFound('booking');
    const id = randomUUID();
    await tx.query(
      `INSERT INTO app.booking_notes (tenant_id, workspace_id, id, booking_id, author_id, visibility, body)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [actor.tenantId, actor.workspaceId, id, input.bookingId, actor.userId, input.visibility, input.body],
    );
    return { status: 201, body: { id } };
  });
}

export async function listBookingNotes(deps: ModuleDeps, actor: WorkspaceActor, bookingId: string) {
  requirePermission(actor, 'customers.notes');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{
      id: string;
      author_id: string;
      visibility: string;
      body: string;
      created_at: Date;
    }>(
      `SELECT id, author_id, visibility, body, created_at FROM app.booking_notes
        WHERE workspace_id = $1 AND booking_id = $2 ORDER BY created_at, id`,
      [actor.workspaceId, bookingId],
    );
    return rows.map((r) => ({
      id: r.id,
      authorId: r.author_id,
      visibility: r.visibility,
      body: r.body,
      createdAt: r.created_at.toISOString(),
    }));
  });
}

// ---- Queries -------------------------------------------------------------------------------------

/** Staff calendar for a time range (at most 31 days). */
export async function listCalendar(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { from: string; to: string; resourceId?: string },
) {
  requirePermission(actor, 'bookings.read');
  const from = parseInstant(input.from, 'from');
  const to = parseInstant(input.to, 'to');
  if (to <= from || to.getTime() - from.getTime() > 31 * 86_400_000)
    throw validation('invalid_range', 'range must be 1 ms to 31 days');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<BookingRow>(
      `SELECT ${COLUMNS} FROM app.bookings
        WHERE workspace_id = $1 AND starts_at < $3 AND ends_at > $2 AND ($4::uuid IS NULL OR resource_id = $4)
        ORDER BY starts_at, id LIMIT 1000`,
      [actor.workspaceId, from.toISOString(), to.toISOString(), input.resourceId ?? null],
    );
    return rows.map(toView);
  });
}

export async function listMyBookings(deps: ModuleDeps, actor: WorkspaceActor): Promise<BookingView[]> {
  requirePermission(actor, 'bookings.read_own');
  return runQuery(deps, actor, async (tx) => {
    const profile = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (!profile) return [];
    const { rows } = await tx.query<BookingRow>(
      `SELECT ${COLUMNS} FROM app.bookings WHERE workspace_id = $1 AND customer_id = $2 ORDER BY starts_at DESC, id LIMIT 100`,
      [actor.workspaceId, profile.id],
    );
    return rows.map(toView);
  });
}

export async function getBooking(deps: ModuleDeps, actor: WorkspaceActor, bookingId: string): Promise<BookingView> {
  const scope = requireAnyPermission(actor, ['bookings.read', 'bookings.read_own']);
  return runQuery(deps, actor, async (tx) => {
    if (!UUID.test(bookingId)) throw notFound('booking');
    const booking = await readBooking(tx, actor.workspaceId, bookingId);
    if (!booking) throw notFound('booking');
    if (scope === 'bookings.read_own') {
      const own = await findProfileForUser(tx, actor.workspaceId, actor.userId);
      if (own?.id !== booking.customerId) throw notFound('booking');
    }
    return booking;
  });
}

/** Confirmed appointments starting in [from, to), for the operational overview (counts only). */
export async function countConfirmedBookings(tx: Tx, workspaceId: string, from: Date, to: Date): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM app.bookings
      WHERE workspace_id = $1 AND status = 'confirmed' AND starts_at >= $2 AND starts_at < $3`,
    [workspaceId, from, to],
  );
  return Number(rows[0]?.n ?? 0);
}
