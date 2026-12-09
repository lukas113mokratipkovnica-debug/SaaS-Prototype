// Workflow B — appointment to confirmation, reminders and DST, against the real database.
// SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { DueReminder, ReminderChannel } from '@saas/mod-booking';
import {
  addBookingNote,
  book,
  cancelBooking,
  cancelRemindersOnConsentWithdrawn,
  claimDueReminders,
  closeBooking,
  createResource,
  deliverClaimed,
  deliverDueReminders,
  getAvailability,
  getBooking,
  inAppReminderChannel,
  listBookingNotes,
  listCalendar,
  listMyBookings,
  reschedule,
} from '@saas/mod-booking';
import { createCatalogItem } from '@saas/mod-catalog';
import { createCustomer, ensureMyProfile, getMyProfile, updateCustomer } from '@saas/mod-customer-profiles';
import type { OutboxEvent } from '@saas/events';
import type { ModuleDeps } from '@saas/module-kernel';
import { configureOperations, DomainError, listMyNotifications, setOpeningHours } from '@saas/module-kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  ALL_MODULES,
  BUSINESS_HOURS,
  DEFAULT_SETTINGS,
  depsFor,
  localDate,
  meta,
  readAs,
  resolveActor,
  runtimePool,
  seedOrg,
  workerPool,
} from './fixtures.js';

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

interface Setup {
  org: Org;
  deps: ModuleDeps;
  owner: WorkspaceActor;
  operator: WorkspaceActor;
  operator2: WorkspaceActor;
  alice: WorkspaceActor;
  bob: WorkspaceActor;
  resourceId: string;
  serviceId: string;
}

async function setup(label: string, timeZone: string, hours = BUSINESS_HOURS, now?: () => Date): Promise<Setup> {
  const org = await seedOrg(label, {
    owner: 'owner',
    operator: 'operator',
    operator2: 'operator',
    alice: 'customer',
    bob: 'customer',
  });
  const deps = depsFor({ [org.workspaceId]: ALL_MODULES }, now);
  const owner = await resolveActor(org, 'owner');
  await configureOperations(deps, owner, { ...DEFAULT_SETTINGS, timeZone }, meta('settings'));
  const resource = await createResource(deps, owner, { name: 'Chair 1', kind: 'staff' }, meta('res'));
  await setOpeningHours(deps, owner, { scope: 'bookings', resourceId: null, entries: hours }, meta('hours'));
  const service = await createCatalogItem(
    deps,
    owner,
    {
      sku: 'S-60',
      kind: 'service',
      name: 'Consultation 60 min',
      priceMinor: 4000,
      currency: 'EUR',
      durationMinutes: 60,
    },
    meta('svc'),
  );
  const alice = await resolveActor(org, 'alice');
  const bob = await resolveActor(org, 'bob');
  await ensureMyProfile(deps, alice, { displayName: 'Alice Test', reminderConsent: true }, meta('p'));
  await ensureMyProfile(deps, bob, { displayName: 'Bob Test', reminderConsent: false }, meta('p'));
  return {
    org,
    deps,
    owner,
    operator: await resolveActor(org, 'operator'),
    operator2: await resolveActor(org, 'operator2'),
    alice,
    bob,
    resourceId: resource.body.id,
    serviceId: service.body.id,
  };
}

let s: Setup;
const ZONE = 'Europe/Zagreb';

beforeAll(async () => {
  s = await setup('bookings', ZONE);
});

afterAll(async () => {
  await Promise.all([runtimePool.end(), workerPool.end()]);
});

describe('Workflow B: appointment to confirmation', () => {
  it('lists availability, books after commit, schedules a reminder and shows the booking to staff', async () => {
    const date = localDate(ZONE, 3);
    const slots = await getAvailability(s.deps, s.alice, {
      resourceId: s.resourceId,
      serviceId: s.serviceId,
      localDate: date,
    });
    // 08:00-20:00 with 60-minute service on a 15-minute grid: 08:00 ... 19:00 = 45 starts.
    expect(slots).toHaveLength(45);
    const slot = slots[4];
    if (!slot) throw new Error('no slot');
    const booked = await book(
      s.deps,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('book'),
    );
    expect(booked.status).toBe(201);
    expect(booked.body).toMatchObject({
      status: 'confirmed',
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      priceMinor: 4000,
    });

    const after = await getAvailability(s.deps, s.alice, {
      resourceId: s.resourceId,
      serviceId: s.serviceId,
      localDate: date,
    });
    // The booked hour blocks every start that would overlap it (4 before it on the grid + itself + 3 after).
    expect(after.map((x) => x.startsAt)).not.toContain(slot.startsAt);
    expect(after).toHaveLength(45 - 7);

    const reminder = await readAs<{ status: string; due_at: Date }>(
      s.org,
      `SELECT status, due_at FROM app.booking_reminders WHERE booking_id = $1`,
      [booked.body.id],
    );
    expect(reminder[0]?.status).toBe('scheduled');
    expect(reminder[0]?.due_at.toISOString()).toBe(
      new Date(new Date(slot.startsAt).getTime() - 86_400_000).toISOString(),
    );

    const calendar = await listCalendar(s.deps, s.operator, { from: slot.startsAt, to: slot.endsAt });
    expect(calendar.map((b) => b.id)).toContain(booked.body.id);
    const audit = await readAs<{ action: string }>(s.org, `SELECT action FROM app.audit_events WHERE target_id = $1`, [
      booked.body.id,
    ]);
    expect(audit.map((a) => a.action)).toEqual(['booking.confirmed']);
    const events = await workerPool.query<{ type: string }>(
      `SELECT type FROM app.outbox_events WHERE workspace_id = $1 AND aggregate_id = $2`,
      [s.org.workspaceId, booked.body.id],
    );
    expect(events.rows.map((e) => e.type)).toEqual(['booking.confirmed.v1']);
    // No reminder without consent.
    const bobs = await book(
      s.deps,
      s.bob,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: (slots[20] as { startsAt: string }).startsAt },
      meta('book'),
    );
    expect(
      await readAs(s.org, `SELECT 1 FROM app.booking_reminders WHERE booking_id = $1`, [bobs.body.id]),
    ).toHaveLength(0);
  });

  it('lets exactly one of many concurrent claims on one slot win (database exclusion constraint)', async () => {
    const date = localDate(ZONE, 4);
    const slot = (
      await getAvailability(s.deps, s.operator, { resourceId: s.resourceId, serviceId: s.serviceId, localDate: date })
    )[8];
    if (!slot) throw new Error('no slot');
    const customers = [];
    for (let i = 0; i < 8; i++) {
      customers.push((await createCustomer(s.deps, s.owner, { displayName: `Walk-in ${i}` }, meta('cust'))).body.id);
    }
    const outcomes = await Promise.allSettled(
      customers.map((customerId) =>
        book(
          s.deps,
          s.operator,
          { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt, customerId },
          meta('race'),
        ),
      ),
    );
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    for (const o of outcomes) {
      if (o.status === 'rejected') expect((o.reason as DomainError).code).toBe('slot_taken');
    }
    // A partially overlapping start (15 minutes later) is refused too.
    const later = new Date(new Date(slot.startsAt).getTime() + 15 * 60_000).toISOString();
    await expectDomainError(
      book(
        s.deps,
        s.operator,
        { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: later, customerId: customers[0] as string },
        meta('x'),
      ),
      'slot_taken',
    );
    const rows = await readAs<{ n: string }>(
      s.org,
      `SELECT count(*) AS n FROM app.bookings WHERE resource_id = $1 AND status = 'confirmed'
         AND tstzrange(starts_at, ends_at) && tstzrange($2::timestamptz, $2::timestamptz + interval '75 minutes')`,
      [s.resourceId, slot.startsAt],
    );
    expect(rows[0]?.n).toBe('1');
    // Even a direct insert by the runtime role cannot create an overlap.
    await expect(
      readAs(
        s.org,
        `UPDATE app.bookings SET starts_at = $2, ends_at = $3 WHERE resource_id = $1 AND status = 'confirmed' AND starts_at <> $2`,
        [s.resourceId, slot.startsAt, slot.endsAt],
      ),
    ).rejects.toThrow(/bookings_no_overlap/);
  });

  it('releases the slot on cancellation and lets someone else take it', async () => {
    const date = localDate(ZONE, 5);
    const slot = (
      await getAvailability(s.deps, s.alice, { resourceId: s.resourceId, serviceId: s.serviceId, localDate: date })
    )[0];
    if (!slot) throw new Error('no slot');
    const first = await book(
      s.deps,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('b'),
    );
    await expectDomainError(
      book(s.deps, s.bob, { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt }, meta('b')),
      'slot_taken',
    );
    const cancelled = await cancelBooking(
      s.deps,
      s.alice,
      { bookingId: first.body.id, expectedVersion: first.body.version },
      meta('c'),
    );
    expect(cancelled.body.status).toBe('cancelled');
    const reminder = await readAs<{ status: string }>(
      s.org,
      `SELECT status FROM app.booking_reminders WHERE booking_id = $1`,
      [first.body.id],
    );
    expect(reminder[0]?.status).toBe('cancelled');
    const second = await book(
      s.deps,
      s.bob,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('b'),
    );
    expect(second.body.status).toBe('confirmed');
    await expectDomainError(
      cancelBooking(s.deps, s.alice, { bookingId: first.body.id, expectedVersion: cancelled.body.version }, meta('c')),
      'not_cancellable',
    );
  });

  it('reschedules with ownership, conflict and reminder rules', async () => {
    const date = localDate(ZONE, 6);
    const slots = await getAvailability(s.deps, s.alice, {
      resourceId: s.resourceId,
      serviceId: s.serviceId,
      localDate: date,
    });
    const [a, , , , b, , , , c] = slots;
    if (!a || !b || !c) throw new Error('no slots');
    const mine = await book(
      s.deps,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: a.startsAt },
      meta('b'),
    );
    await book(s.deps, s.bob, { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: b.startsAt }, meta('b'));
    await expectDomainError(
      reschedule(
        s.deps,
        s.alice,
        { bookingId: mine.body.id, startsAt: b.startsAt, expectedVersion: mine.body.version },
        meta('r'),
      ),
      'slot_taken',
    );
    await expectDomainError(
      reschedule(
        s.deps,
        s.bob,
        { bookingId: mine.body.id, startsAt: c.startsAt, expectedVersion: mine.body.version },
        meta('r'),
      ),
      'booking_not_found',
    );
    const moved = await reschedule(
      s.deps,
      s.alice,
      { bookingId: mine.body.id, startsAt: c.startsAt, expectedVersion: mine.body.version },
      meta('r'),
    );
    expect(moved.body).toMatchObject({ startsAt: c.startsAt, version: 2 });
    const reminder = await readAs<{ due_at: Date }>(
      s.org,
      `SELECT due_at FROM app.booking_reminders WHERE booking_id = $1`,
      [mine.body.id],
    );
    expect(reminder[0]?.due_at.toISOString()).toBe(new Date(new Date(c.startsAt).getTime() - 86_400_000).toISOString());
    await expectDomainError(
      reschedule(s.deps, s.alice, { bookingId: mine.body.id, startsAt: a.startsAt, expectedVersion: 1 }, meta('r')),
      'version_conflict',
    );
    // Off-grid and outside-hours requests are refused before any write.
    const offGrid = new Date(new Date(a.startsAt).getTime() + 7 * 60_000).toISOString();
    await expectDomainError(
      book(s.deps, s.alice, { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: offGrid }, meta('x')),
      'outside_hours',
    );
    await expectDomainError(
      book(
        s.deps,
        s.alice,
        { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: '2030-01-01T10:00' },
        meta('x'),
      ),
      'invalid_instant',
    );
  });

  it('enforces the customer cancellation cutoff but lets staff act, and only staff close appointments', async () => {
    const date = localDate(ZONE, 7);
    const slot = (
      await getAvailability(s.deps, s.alice, { resourceId: s.resourceId, serviceId: s.serviceId, localDate: date })
    )[10];
    if (!slot) throw new Error('no slot');
    const booked = await book(
      s.deps,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('b'),
    );
    // Pretend it is 30 minutes before the start (cutoff is 120 minutes).
    const late = { ...s.deps, now: () => new Date(new Date(slot.startsAt).getTime() - 30 * 60_000) };
    await expectDomainError(
      cancelBooking(late, s.alice, { bookingId: booked.body.id, expectedVersion: 1 }, meta('c')),
      'cutoff_passed',
    );
    await expectDomainError(
      closeBooking(
        late,
        s.operator,
        { bookingId: booked.body.id, expectedVersion: 1, outcome: 'completed' },
        meta('c'),
      ),
      'not_started',
    );
    const after = { ...s.deps, now: () => new Date(new Date(slot.endsAt).getTime() + 60_000) };
    await expectDomainError(
      closeBooking(after, s.alice, { bookingId: booked.body.id, expectedVersion: 1, outcome: 'completed' }, meta('c')),
      'permission_denied',
    );
    const closed = await closeBooking(
      after,
      s.operator,
      { bookingId: booked.body.id, expectedVersion: 1, outcome: 'no_show' },
      meta('c'),
    );
    expect(closed.body.status).toBe('no_show');
  });

  it('isolates private and internal staff notes and hides them from customers', async () => {
    const date = localDate(ZONE, 8);
    const slot = (
      await getAvailability(s.deps, s.alice, { resourceId: s.resourceId, serviceId: s.serviceId, localDate: date })
    )[0];
    if (!slot) throw new Error('no slot');
    const booked = await book(
      s.deps,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('b'),
    );
    await addBookingNote(
      s.deps,
      s.operator,
      { bookingId: booked.body.id, visibility: 'private', body: 'PRIVATE-MARKER' },
      meta('n'),
    );
    await addBookingNote(
      s.deps,
      s.operator,
      { bookingId: booked.body.id, visibility: 'internal', body: 'INTERNAL-MARKER' },
      meta('n'),
    );
    expect((await listBookingNotes(s.deps, s.operator, booked.body.id)).map((n) => n.body).sort()).toEqual([
      'INTERNAL-MARKER',
      'PRIVATE-MARKER',
    ]);
    expect((await listBookingNotes(s.deps, s.operator2, booked.body.id)).map((n) => n.body)).toEqual([
      'INTERNAL-MARKER',
    ]);
    await expectDomainError(listBookingNotes(s.deps, s.alice, booked.body.id), 'permission_denied');
    // The customer's own view of the booking carries no staff notes.
    expect(JSON.stringify(await getBooking(s.deps, s.alice, booked.body.id))).not.toMatch(/MARKER/);
    // Note bodies never reach audit metadata or the outbox.
    const leaks = await workerPool.query(
      `SELECT 1 FROM app.outbox_events WHERE workspace_id = $1 AND payload::text LIKE '%MARKER%'`,
      [s.org.workspaceId],
    );
    expect(leaks.rowCount).toBe(0);
    expect(await readAs(s.org, `SELECT 1 FROM app.audit_events WHERE metadata::text LIKE '%MARKER%'`)).toHaveLength(0);
    // Note writes are audited (ids and visibility only).
    const noteAudit = await readAs<{ action: string }>(
      s.org,
      `SELECT action FROM app.audit_events WHERE target_id = $1 AND action = 'booking.note_added'`,
      [booked.body.id],
    );
    expect(noteAudit).toHaveLength(2);
  });

  it('keeps customers to their own bookings and staff scopes to staff', async () => {
    const bobsBookings = await listMyBookings(s.deps, s.bob);
    expect(bobsBookings.length).toBeGreaterThan(0);
    const one = bobsBookings[0];
    if (!one) throw new Error('none');
    await expectDomainError(getBooking(s.deps, s.alice, one.id), 'booking_not_found');
    expect((await listMyBookings(s.deps, s.alice)).map((b) => b.id)).not.toContain(one.id);
    await expectDomainError(
      listCalendar(s.deps, s.alice, { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' }),
      'permission_denied',
    );
    await expectDomainError(
      createResource(s.deps, s.operator, { name: 'X', kind: 'room' }, meta('x')),
      'permission_denied',
    );
    await expectDomainError(
      book(
        s.deps,
        s.alice,
        { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: one.startsAt, customerId: one.customerId },
        meta('x'),
      ),
      'customer_not_found',
    );
  });
});

describe('Time zones and daylight saving time', () => {
  // Fixed "now" so the DST dates stay inside the booking horizon regardless of when tests run.
  const fixedNow = () => new Date('2027-03-01T10:00:00Z');
  const NIGHT = [{ isoWeekday: 7, opensMinute: 0, closesMinute: 360 }]; // Sundays 00:00-06:00 local
  let dst: Setup;

  beforeAll(async () => {
    dst = await setup('dst', ZONE, NIGHT, fixedNow);
  });

  it('skips the non-existent local hour when DST starts (Europe/Zagreb, 2027-03-28)', async () => {
    const slots = await getAvailability(dst.deps, dst.alice, {
      resourceId: dst.resourceId,
      serviceId: dst.serviceId,
      localDate: '2027-03-28',
    });
    const starts = slots.map((x) => x.startsAt);
    // 00:00-05:00 local every 15 min = 21 local times, minus 02:00/02:15/02:30/02:45 that do not exist.
    expect(starts).toHaveLength(17);
    expect(starts[0]).toBe('2027-03-27T23:00:00.000Z'); // 00:00 CET (+01:00)
    expect(starts).toContain('2027-03-28T00:45:00.000Z'); // 01:45 CET
    expect(starts).toContain('2027-03-28T01:00:00.000Z'); // 03:00 CEST (+02:00), right after the gap
    expect(starts[starts.length - 1]).toBe('2027-03-28T03:00:00.000Z'); // 05:00 CEST
    expect(new Set(starts).size).toBe(starts.length);
    // Every slot is exactly 60 real minutes long, even across the transition.
    for (const x of slots) expect(new Date(x.endsAt).getTime() - new Date(x.startsAt).getTime()).toBe(3_600_000);
  });

  it('books both occurrences of the repeated hour when DST ends (2027-10-31) without overlap errors', async () => {
    // 02:30 local happens twice: 00:30Z (CEST) and 01:30Z (CET). They are different instants.
    const first = await book(
      dst.deps,
      dst.alice,
      { resourceId: dst.resourceId, serviceId: dst.serviceId, startsAt: '2027-10-31T02:30:00+02:00' },
      meta('d1'),
    );
    const second = await book(
      dst.deps,
      dst.bob,
      { resourceId: dst.resourceId, serviceId: dst.serviceId, startsAt: '2027-10-31T02:30:00+01:00' },
      meta('d2'),
    );
    expect(first.body.startsAt).toBe('2027-10-31T00:30:00.000Z');
    expect(second.body.startsAt).toBe('2027-10-31T01:30:00.000Z');
    await expectDomainError(
      book(
        dst.deps,
        dst.alice,
        { resourceId: dst.resourceId, serviceId: dst.serviceId, startsAt: '2027-10-31T01:00:00Z' },
        meta('d3'),
      ),
      'slot_taken',
    );
    // A Saturday (no hours) and a start that would end after closing are refused.
    await expectDomainError(
      book(
        dst.deps,
        dst.alice,
        { resourceId: dst.resourceId, serviceId: dst.serviceId, startsAt: '2027-10-30T01:00:00+02:00' },
        meta('d4'),
      ),
      'outside_hours',
    );
    await expectDomainError(
      book(
        dst.deps,
        dst.alice,
        { resourceId: dst.resourceId, serviceId: dst.serviceId, startsAt: '2027-10-31T05:15:00+01:00' },
        meta('d5'),
      ),
      'outside_hours',
    );
  });

  it('converts the same local opening time to different instants per workspace time zone', async () => {
    const ny = await setup('newyork', 'America/New_York', BUSINESS_HOURS, fixedNow);
    const zg = await setup('zagreb', ZONE, BUSINESS_HOURS, fixedNow);
    const nySlots = await getAvailability(ny.deps, ny.alice, {
      resourceId: ny.resourceId,
      serviceId: ny.serviceId,
      localDate: '2027-03-10',
    });
    const zgSlots = await getAvailability(zg.deps, zg.alice, {
      resourceId: zg.resourceId,
      serviceId: zg.serviceId,
      localDate: '2027-03-10',
    });
    expect(nySlots[0]?.startsAt).toBe('2027-03-10T13:00:00.000Z'); // 08:00 EST (-05:00)
    expect(zgSlots[0]?.startsAt).toBe('2027-03-10T07:00:00.000Z'); // 08:00 CET (+01:00)
    // US DST starts 2027-03-14, two weeks before Europe: 08:00 EDT is 12:00Z.
    const nyAfter = await getAvailability(ny.deps, ny.alice, {
      resourceId: ny.resourceId,
      serviceId: ny.serviceId,
      localDate: '2027-03-15',
    });
    expect(nyAfter[0]?.startsAt).toBe('2027-03-15T12:00:00.000Z');
  });
});

describe('Reminder delivery (worker role)', () => {
  /** A booking whose reminder is already due: booked "in the past" through an injected clock. */
  async function dueBooking(daysAgo: number): Promise<string> {
    const date = localDate(ZONE, -daysAgo);
    const past = { ...s.deps, now: () => new Date(Date.now() - (daysAgo + 3) * 86_400_000) };
    const slot = (
      await getAvailability(past, s.alice, { resourceId: s.resourceId, serviceId: s.serviceId, localDate: date })
    )[0];
    if (!slot) throw new Error('no slot');
    const booked = await book(
      past,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('due'),
    );
    return booked.body.id;
  }

  const fast = { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5, leaseMs: 60_000 };

  it('delivers once in-app, and a second run sends nothing more', async () => {
    const bookingId = await dueBooking(1);
    const first = await deliverDueReminders(workerPool, inAppReminderChannel, { policy: fast, limit: 500 });
    expect(first.sent).toBeGreaterThanOrEqual(1);
    const second = await deliverDueReminders(workerPool, inAppReminderChannel, { policy: fast, limit: 500 });
    expect(second.sent).toBe(0);
    const inbox = (await listMyNotifications(s.deps, s.alice, 100)).filter((n) => n.payload.bookingId === bookingId);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]?.kind).toBe('booking.reminder');
    const r = await readAs<{ status: string; attempts: number }>(
      s.org,
      `SELECT status, attempts FROM app.booking_reminders WHERE booking_id = $1`,
      [bookingId],
    );
    expect(r[0]).toEqual({ status: 'sent', attempts: 1 });
  });

  it('retries a failing channel with backoff, then marks the reminder failed (no silent success)', async () => {
    const bookingId = await dueBooking(2);
    const failing: ReminderChannel = {
      name: 'flaky',
      deliver: () => Promise.reject(new Error('provider unavailable')),
    };
    const run1 = await deliverDueReminders(workerPool, failing, { policy: fast, limit: 500 });
    expect(run1.retried).toBeGreaterThanOrEqual(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const run2 = await deliverDueReminders(workerPool, failing, { policy: fast, limit: 500 });
    expect(run2.failed).toBeGreaterThanOrEqual(1);
    const r = await readAs<{ status: string; attempts: number; last_error: string }>(
      s.org,
      `SELECT status, attempts, last_error FROM app.booking_reminders WHERE booking_id = $1`,
      [bookingId],
    );
    expect(r[0]).toEqual({ status: 'failed', attempts: 2, last_error: 'flaky: Error' });
    expect(
      (await listMyNotifications(s.deps, s.alice, 100)).filter((n) => n.payload.bookingId === bookingId),
    ).toHaveLength(0);
  });

  it('fences a stale claim: a reminder rescheduled after it was claimed is not sent by the old claim', async () => {
    const bookingId = await dueBooking(3);
    const claimed: DueReminder[] = (await claimDueReminders(workerPool, 500)).filter((d) => d.bookingId === bookingId);
    expect(claimed).toHaveLength(1);
    // Staff move the appointment far ahead meanwhile; that resets the reminder and its claim.
    const booking = await getBooking(s.deps, s.operator, bookingId);
    const future = (
      await getAvailability(s.deps, s.operator, {
        resourceId: s.resourceId,
        serviceId: s.serviceId,
        localDate: localDate(ZONE, 20),
      })
    )[0];
    if (!future) throw new Error('no slot');
    await reschedule(
      s.deps,
      s.operator,
      { bookingId, startsAt: future.startsAt, expectedVersion: booking.version },
      meta('move'),
    );
    const result = await deliverClaimed(workerPool, inAppReminderChannel, claimed);
    expect(result).toEqual({ sent: 0, retried: 0, failed: 0, stale: 1 });
    const r = await readAs<{ status: string }>(
      s.org,
      `SELECT status FROM app.booking_reminders WHERE booking_id = $1`,
      [bookingId],
    );
    expect(r[0]?.status).toBe('scheduled');
    expect(
      (await listMyNotifications(s.deps, s.alice, 100)).filter((n) => n.payload.bookingId === bookingId),
    ).toHaveLength(0);
  });

  it('gives the worker role no access to booking content', async () => {
    await expect(workerPool.query(`SELECT * FROM app.bookings LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(workerPool.query(`SELECT * FROM app.customer_profiles LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(workerPool.query(`UPDATE app.booking_reminders SET due_at = now()`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('cancels scheduled reminders when the customer withdraws consent (outbox handler)', async () => {
    const slot = (
      await getAvailability(s.deps, s.alice, {
        resourceId: s.resourceId,
        serviceId: s.serviceId,
        localDate: localDate(ZONE, 6),
      })
    )[2];
    if (!slot) throw new Error('no slot');
    const booked = await book(
      s.deps,
      s.alice,
      { resourceId: s.resourceId, serviceId: s.serviceId, startsAt: slot.startsAt },
      meta('consent'),
    );
    const statusOf = async () =>
      (
        await readAs<{ status: string }>(s.org, `SELECT status FROM app.booking_reminders WHERE booking_id = $1`, [
          booked.body.id,
        ])
      )[0]?.status;
    expect(await statusOf()).toBe('scheduled');

    const profile = await getMyProfile(s.deps, s.alice);
    if (!profile) throw new Error('no profile');
    await updateCustomer(
      s.deps,
      s.owner,
      {
        customerId: profile.id,
        expectedVersion: profile.version,
        displayName: profile.displayName,
        reminderConsent: false,
      },
      meta('consent'),
    );
    const { rows } = await workerPool.query<{ id: string; payload: Record<string, unknown> }>(
      `SELECT id, payload FROM app.outbox_events
        WHERE workspace_id = $1 AND aggregate_id = $2 AND type = 'customer.updated.v1'
        ORDER BY occurred_at DESC LIMIT 1`,
      [s.org.workspaceId, profile.id],
    );
    const stored = rows[0];
    if (!stored) throw new Error('no customer.updated.v1 event');
    expect(stored.payload).toMatchObject({ userId: s.alice.userId, reminderConsent: false });
    const event = {
      id: stored.id,
      tenantId: s.org.tenantId,
      workspaceId: s.org.workspaceId,
      type: 'customer.updated.v1',
      payload: stored.payload,
    } as OutboxEvent;
    const handler = cancelRemindersOnConsentWithdrawn(workerPool);

    // The same payload for another workspace changes nothing here.
    await handler({ ...event, workspaceId: randomUUID(), tenantId: randomUUID() });
    expect(await statusOf()).toBe('scheduled');

    await handler(event);
    expect(await statusOf()).toBe('cancelled');
    await handler(event); // redelivery is harmless
    expect(await statusOf()).toBe('cancelled');
    const run = await deliverDueReminders(workerPool, inAppReminderChannel, { policy: fast, limit: 500 });
    expect(run.sent).toBe(0);
  });
});
