import { book, cancelBooking, getAvailability, listMyBookings, listResources } from '@saas/mod-booking';
import { listCatalog } from '@saas/mod-catalog';
import { listStock } from '@saas/mod-inventory';
import { listMyOrders } from '@saas/mod-orders';
import { createTask } from '@saas/mod-tasks';
import { z } from 'zod';
import { defineTool } from './definitions.js';

/**
 * Tools over the F3 domain services. Each tool calls the same module function a human request
 * would; the module re-checks its own permission, entitlement and invariants inside its
 * transaction, so the tool layer narrows authority and never widens it. Outputs are reduced to
 * what an assistant needs (no internal notes, no other customers' data).
 */
const uuid = z.uuid();
const localDate = z.iso.date();

export const listServices = defineTool({
  id: 'catalog.list_services@1',
  moduleId: 'mod.digital-catalogue',
  description: 'List the bookable services with duration and price.',
  input: z.object({}).strict(),
  output: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      durationMinutes: z.number().nullable(),
      priceMinor: z.number(),
      currency: z.string(),
    }),
  ),
  anyPermission: ['catalog.read'],
  risk: 'read',
  effect: 'none',
  timeoutMs: 5000,
  maxCallsPerTask: 3,
  monetaryLimitMinor: null,
  idempotency: 'read_only',
  async run({ deps, actor }) {
    const items = await listCatalog(deps, actor, { kind: 'service' });
    return items.map((i) => ({
      id: i.id,
      name: i.name,
      durationMinutes: i.durationMinutes,
      priceMinor: i.priceMinor,
      currency: i.currency,
    }));
  },
});

export const listBookableResources = defineTool({
  id: 'booking.list_resources@1',
  moduleId: 'mod.reservations',
  description: 'List the resources (staff, rooms, tables) that appointments can be booked with.',
  input: z.object({}).strict(),
  output: z.array(z.object({ id: uuid, name: z.string(), kind: z.string() })),
  anyPermission: ['bookings.read', 'bookings.book_own'],
  risk: 'read',
  effect: 'none',
  timeoutMs: 5000,
  maxCallsPerTask: 3,
  monetaryLimitMinor: null,
  idempotency: 'read_only',
  async run({ deps, actor }) {
    const resources = (await listResources(deps, actor)) as { id: string; name: string; kind: string }[];
    return resources.map((r) => ({ id: r.id, name: r.name, kind: r.kind }));
  },
});

export const findSlots = defineTool({
  id: 'booking.find_slots@1',
  moduleId: 'mod.reservations',
  description: 'Free appointment start times for one service and resource on one local date.',
  input: z.object({ resourceId: uuid, serviceId: uuid, localDate }).strict(),
  output: z.array(z.object({ startsAt: z.string(), endsAt: z.string() })),
  anyPermission: ['bookings.read', 'bookings.book_own'],
  risk: 'read',
  effect: 'none',
  timeoutMs: 5000,
  maxCallsPerTask: 5,
  monetaryLimitMinor: null,
  idempotency: 'read_only',
  async run({ deps, actor }, input) {
    const slots = await getAvailability(deps, actor, input);
    return slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt }));
  },
});

export const bookOwnAppointment = defineTool({
  id: 'booking.book_own@1',
  moduleId: 'mod.reservations',
  description: 'Book an appointment for the signed-in customer at one of the free start times.',
  input: z.object({ resourceId: uuid, serviceId: uuid, startsAt: z.iso.datetime({ offset: true }) }).strict(),
  output: z.object({ bookingId: uuid, startsAt: z.string(), status: z.string(), replayed: z.boolean() }),
  anyPermission: ['bookings.book_own'],
  risk: 'low',
  effect: 'internal',
  timeoutMs: 10000,
  maxCallsPerTask: 1,
  monetaryLimitMinor: null,
  idempotency: 'step_key',
  async run({ deps, actor, meta }, input) {
    const result = await book(deps, actor, input, meta);
    return {
      bookingId: result.body.id,
      startsAt: result.body.startsAt,
      status: result.body.status,
      replayed: result.replayed,
    };
  },
});

export const listMyAppointments = defineTool({
  id: 'booking.list_mine@1',
  moduleId: 'mod.reservations',
  description: "List the signed-in customer's own appointments.",
  input: z.object({}).strict(),
  output: z.array(z.object({ id: uuid, startsAt: z.string(), status: z.string(), version: z.number() })),
  anyPermission: ['bookings.read_own'],
  risk: 'read',
  effect: 'none',
  timeoutMs: 5000,
  maxCallsPerTask: 3,
  monetaryLimitMinor: null,
  idempotency: 'read_only',
  async run({ deps, actor }) {
    const bookings = await listMyBookings(deps, actor);
    return bookings.map((b) => ({ id: b.id, startsAt: b.startsAt, status: b.status, version: b.version }));
  },
});

export const cancelOwnAppointment = defineTool({
  id: 'booking.cancel_own@1',
  moduleId: 'mod.reservations',
  description: "Cancel one of the signed-in customer's own appointments.",
  input: z.object({ bookingId: uuid, expectedVersion: z.number().int().positive() }).strict(),
  output: z.object({ bookingId: uuid, status: z.string(), replayed: z.boolean() }),
  anyPermission: ['bookings.book_own'],
  // Cancelling frees a slot that someone else may take at once: not silently reversible.
  risk: 'medium',
  effect: 'internal',
  timeoutMs: 10000,
  maxCallsPerTask: 1,
  monetaryLimitMinor: null,
  idempotency: 'step_key',
  async run({ deps, actor, meta }, input) {
    const result = await cancelBooking(deps, actor, { ...input, reason: 'cancelled through assistant' }, meta);
    return { bookingId: result.body.id, status: result.body.status, replayed: result.replayed };
  },
});

export const myOrderStatus = defineTool({
  id: 'orders.my_status@1',
  moduleId: 'mod.orders',
  description: "Status of the signed-in customer's own orders.",
  input: z.object({}).strict(),
  output: z.array(z.object({ number: z.number(), status: z.string(), totalMinor: z.number(), currency: z.string() })),
  anyPermission: ['orders.read_own'],
  risk: 'read',
  effect: 'none',
  timeoutMs: 5000,
  maxCallsPerTask: 3,
  monetaryLimitMinor: null,
  idempotency: 'read_only',
  async run({ deps, actor }) {
    const orders = await listMyOrders(deps, actor);
    return orders.map((o) => ({ number: o.number, status: o.status, totalMinor: o.totalMinor, currency: o.currency }));
  },
});

export const lowStockReport = defineTool({
  id: 'inventory.low_stock@1',
  moduleId: 'mod.stock-management',
  description: 'Stock items at or below their reorder threshold.',
  input: z.object({}).strict(),
  output: z.array(
    z.object({
      stockItemId: uuid,
      sku: z.string(),
      name: z.string(),
      onHand: z.number(),
      reorderThreshold: z.number(),
    }),
  ),
  anyPermission: ['inventory.read'],
  risk: 'read',
  effect: 'none',
  timeoutMs: 5000,
  maxCallsPerTask: 2,
  monetaryLimitMinor: null,
  idempotency: 'read_only',
  async run({ deps, actor }) {
    const items = await listStock(deps, actor);
    return items
      .filter((i) => i.onHand <= i.reorderThreshold)
      .map((i) => ({
        stockItemId: i.id,
        sku: i.sku,
        name: i.name,
        onHand: i.onHand,
        reorderThreshold: i.reorderThreshold,
      }));
  },
});

export const createFollowUpTask = defineTool({
  id: 'tasks.create@1',
  moduleId: 'mod.task-management',
  description: 'Create a task on the team board, optionally linked to a stock item, order or booking.',
  input: z
    .object({
      title: z.string().min(1).max(200),
      priority: z.enum(['low', 'normal', 'high']),
      subject: z
        .object({ type: z.enum(['order', 'booking', 'customer', 'stock_item', 'conversation']), id: uuid })
        .strict()
        .nullable(),
    })
    .strict(),
  output: z.object({ taskId: uuid, replayed: z.boolean() }),
  anyPermission: ['tasks.manage'],
  risk: 'low',
  effect: 'internal',
  timeoutMs: 10000,
  maxCallsPerTask: 10,
  monetaryLimitMinor: null,
  idempotency: 'step_key',
  async run({ deps, actor, meta }, input) {
    const result = await createTask(deps, actor, input, meta);
    return { taskId: result.body.id, replayed: result.replayed };
  },
});

export const F3_TOOLS = [
  listServices,
  listBookableResources,
  findSlots,
  bookOwnAppointment,
  listMyAppointments,
  cancelOwnAppointment,
  myOrderStatus,
  lowStockReport,
  createFollowUpTask,
] as const;
