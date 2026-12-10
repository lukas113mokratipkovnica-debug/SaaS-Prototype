import { z } from 'zod';

/**
 * HTTP contracts of the F3 business modules (Workflow A: catalog to order; Workflow B: booking).
 * Routes live under `/v1/workspaces/:workspaceId/<module>`. These schemas check the request shape
 * and serialize responses; the business rules (limits, permissions, state transitions) stay in the
 * module services, which validate again and are the authority.
 */

const Id = z.uuid();
const Instant = z.iso.datetime({ offset: true });
const Minor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const Version = z.number().int().min(1);
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Note = z.string().max(1000).nullable();

/** Lists of the F3 modules return one bounded page; cursor paging is backlog work (BL-F3-01). */
export const ItemsOf = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item) });

export const ModuleIdParams = <K extends string>(key: K) =>
  z.strictObject({ workspaceId: Id, ...({ [key]: Id } as Record<K, typeof Id>) });

// Catalog (#05 Digital Catalogue) ----------------------------------------------------------------

export const CatalogKind = z.enum(['product', 'service']);

export const CatalogItemView = z.strictObject({
  id: Id,
  sku: z.string(),
  kind: CatalogKind,
  name: z.string(),
  description: z.string().nullable(),
  priceMinor: Minor,
  currency: Currency,
  stockItemId: Id.nullable(),
  stockUnitsPerItem: z.number().int().nullable(),
  maxQuantityPerOrder: z.number().int(),
  durationMinutes: z.number().int().nullable(),
  active: z.boolean(),
  version: Version,
});

export const CatalogListQuery = z.strictObject({
  kind: CatalogKind.optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
});

export const CreateCatalogItemRequest = z.strictObject({
  sku: z.string().min(1).max(64),
  kind: CatalogKind,
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  priceMinor: Minor,
  currency: Currency,
  stockItemId: Id.nullable().optional(),
  stockUnitsPerItem: z.number().int().min(1).nullable().optional(),
  maxQuantityPerOrder: z.number().int().min(1).optional(),
  durationMinutes: z.number().int().min(1).nullable().optional(),
});

export const UpdateCatalogItemRequest = z.strictObject({
  expectedVersion: Version,
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullable(),
  priceMinor: Minor,
  maxQuantityPerOrder: z.number().int().min(1),
  active: z.boolean(),
});

// Customer profiles (#06) ------------------------------------------------------------------------

export const CustomerProfileView = z.strictObject({
  id: Id,
  userId: Id.nullable(),
  displayName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  reminderConsent: z.boolean(),
  status: z.enum(['active', 'archived']),
  version: Version,
});

export const ProfileRequest = z.strictObject({
  displayName: z.string().min(1).max(200),
  email: z.string().max(320).nullable().optional(),
  phone: z.string().max(32).nullable().optional(),
  reminderConsent: z.boolean().optional(),
});

export const MyProfileResponse = z.strictObject({ profile: CustomerProfileView.nullable() });

// Orders (#10 Online Ordering, #11 Order Management) ----------------------------------------------

export const OrderStatusSchema = z.enum([
  'submitted',
  'confirmed',
  'in_progress',
  'completed',
  'cancelled',
  'rejected',
]);
export const OrderActionSchema = z.enum(['confirm', 'reject', 'start', 'complete', 'cancel']);

export const OrderView = z.strictObject({
  id: Id,
  number: z.number().int(),
  customerId: Id,
  channel: z.enum(['portal', 'staff']),
  status: OrderStatusSchema,
  currency: Currency,
  totalMinor: Minor,
  customerNote: z.string().nullable(),
  statusReason: z.string().nullable(),
  stockConsumed: z.boolean(),
  createdAt: Instant,
  updatedAt: Instant,
  version: Version,
  lines: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      catalogItemId: Id,
      sku: z.string(),
      name: z.string(),
      unitPriceMinor: Minor,
      quantity: z.number().int(),
      lineTotalMinor: Minor,
    }),
  ),
});

export const PlaceOrderRequest = z.strictObject({
  customerId: Id.optional(),
  lines: z
    .array(z.strictObject({ catalogItemId: Id, quantity: z.number().int().min(1) }))
    .min(1)
    .max(50),
  note: Note.optional(),
  expectedTotalMinor: Minor.optional(),
  confirmNow: z.boolean().optional(),
});

export const OrderTransitionRequest = z.strictObject({
  action: OrderActionSchema,
  expectedVersion: Version,
  reason: Note.optional(),
});

export const OrderListQuery = z.strictObject({
  status: z
    .string()
    .max(200)
    .transform((value) => value.split(','))
    .pipe(z.array(OrderStatusSchema).min(1))
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const OrderTimeline = ItemsOf(
  z.strictObject({ from: OrderStatusSchema.nullable(), to: OrderStatusSchema, occurredAt: Instant }),
);

// Booking (#13 Calendar availability, #14 Reservations) -------------------------------------------

export const ResourceKind = z.enum(['staff', 'room', 'equipment', 'table', 'other']);
export const ResourceView = z.strictObject({ id: Id, name: z.string(), kind: ResourceKind, active: z.boolean() });
export const CreateResourceRequest = z.strictObject({ name: z.string().min(1).max(200), kind: ResourceKind });

export const SlotView = z.strictObject({ startsAt: Instant, endsAt: Instant });
export const AvailabilityQuery = z.strictObject({
  resourceId: Id,
  serviceId: Id,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const BookingView = z.strictObject({
  id: Id,
  resourceId: Id,
  serviceId: Id,
  customerId: Id,
  startsAt: Instant,
  endsAt: Instant,
  status: z.enum(['confirmed', 'cancelled', 'completed', 'no_show']),
  priceMinor: Minor,
  currency: Currency,
  customerNote: z.string().nullable(),
  cancelReason: z.string().nullable(),
  version: Version,
});

export const BookRequest = z.strictObject({
  resourceId: Id,
  serviceId: Id,
  startsAt: Instant,
  customerId: Id.optional(),
  note: Note.optional(),
});
export const RescheduleRequest = z.strictObject({ startsAt: Instant, expectedVersion: Version });
export const CancelBookingRequest = z.strictObject({ expectedVersion: Version, reason: Note.optional() });
export const CloseBookingRequest = z.strictObject({
  expectedVersion: Version,
  outcome: z.enum(['completed', 'no_show']),
});
export const CalendarQuery = z.strictObject({ from: Instant, to: Instant, resourceId: Id.optional() });

// Notifications (kernel) --------------------------------------------------------------------------

export const NotificationView = z.strictObject({
  id: Id,
  kind: z.string(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: Instant,
  readAt: Instant.nullable(),
});

// Operations settings and opening hours (kernel) ---------------------------------------------------

const SettingsFields = {
  timeZone: z.string().min(1).max(64),
  currency: Currency,
  ordersAutoAccept: z.boolean(),
  maxOrderLines: z.number().int(),
  bookingSlotMinutes: z.number().int(),
  bookingMinNoticeMinutes: z.number().int(),
  bookingHorizonDays: z.number().int(),
  customerCancelCutoffMinutes: z.number().int(),
  reminderLeadMinutes: z.number().int(),
};
export const OperationsSettingsRequest = z.strictObject(SettingsFields);
export const OperationsSettingsView = z.strictObject({ ...SettingsFields, version: Version });

const HoursEntry = z.strictObject({
  isoWeekday: z.number().int().min(1).max(7),
  opensMinute: z.number().int().min(0).max(1440),
  closesMinute: z.number().int().min(0).max(1440),
});
export const OpeningHoursRequest = z.strictObject({
  scope: z.enum(['orders', 'bookings']),
  resourceId: Id.nullable(),
  entries: z.array(HoursEntry).max(50),
});
export const OpeningHoursView = OpeningHoursRequest;
