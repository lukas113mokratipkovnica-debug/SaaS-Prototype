import type { WorkspaceActor } from '@saas/authorization';
import {
  AvailabilityQuery,
  BookingView,
  BookRequest,
  CalendarQuery,
  CancelBookingRequest,
  CatalogItemView,
  CatalogListQuery,
  CloseBookingRequest,
  CreateCatalogItemRequest,
  CreateResourceRequest,
  CustomerProfileView,
  ItemsOf,
  ModuleIdParams,
  MyProfileResponse,
  NotificationView,
  OpeningHoursRequest,
  OpeningHoursView,
  OperationsSettingsRequest,
  OperationsSettingsView,
  OrderListQuery,
  OrderTimeline,
  OrderTransitionRequest,
  OrderView,
  PlaceOrderRequest,
  ProfileRequest,
  RescheduleRequest,
  ResourceView,
  SlotView,
  UpdateCatalogItemRequest,
} from '@saas/contracts';
import * as booking from '@saas/mod-booking';
import * as catalog from '@saas/mod-catalog';
import * as customers from '@saas/mod-customer-profiles';
import * as orders from '@saas/mod-orders';
import {
  configureOperations,
  getSettings,
  listMyNotifications,
  setOpeningHours,
  type CommandMeta,
  type CommandResult,
  type EntitlementGate,
  type ModuleDeps,
} from '@saas/module-kernel';
import { ForbiddenError } from '@saas/tenancy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { productionEntitlementGate } from '@saas/modules';
import type { ModuleRegistration, ModuleRouteContext } from './module-host.js';

/**
 * HTTP adapters for the F3 business modules (Workflow A: catalog, customer profile, order,
 * notification; Workflow B: resources, availability, booking). Each route authenticates, resolves
 * the actor from the session and membership through the module host, validates the request with
 * the `@saas/contracts` schema and calls the module service, which checks permissions and
 * entitlements again inside its own workspace transaction. Writes need an Idempotency-Key and are
 * refused for support access before any module code runs.
 *
 * Entitlements: `server.ts` mounts these routes with `productionBusinessModules`, which uses the F2
 * production gate (`@saas/modules`, ADR-0020 §7): a module answers only in an active workspace with an
 * active installation under an active subscription whose plan includes it. Every module command AND
 * read checks the gate inside its own workspace transaction, before any lookup (review finding R1).
 * Exempt by design: `operations` (settings, opening hours) and `notifications` (own in-app inbox)
 * belong to the workspace kernel, not to a catalog module; they are guarded by membership,
 * permissions and `withWorkspace`, which refuses an inactive tenant or workspace. Tests may pass
 * their own gate.
 */
export interface BusinessModuleOptions {
  entitlements: EntitlementGate;
  now?: () => Date;
}

type Defined<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

/** Drop keys whose value is undefined (exactOptionalPropertyTypes: absent, not undefined). */
function defined<T extends object>(value: T): Defined<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Defined<T>;
}

function deps(host: ModuleRouteContext, options: BusinessModuleOptions): ModuleDeps {
  return { pool: host.pool, entitlements: options.entitlements, ...(options.now ? { now: options.now } : {}) };
}

function actorOf(host: ModuleRouteContext, request: FastifyRequest): Promise<WorkspaceActor> {
  return host.read(request, (_tx, actor) => Promise.resolve(actor));
}

/** Actor and command metadata for a write. Support access is read-only (F1 review finding L1). */
async function writer(
  host: ModuleRouteContext,
  request: FastifyRequest,
): Promise<{ actor: WorkspaceActor; meta: CommandMeta }> {
  const actor = await actorOf(host, request);
  if (actor.kind !== 'member') throw new ForbiddenError('support access is read-only');
  return { actor, meta: { idempotencyKey: host.idempotencyKey(request), correlationId: request.id } };
}

function sendResult(reply: FastifyReply, schema: z.ZodType, result: CommandResult<unknown>) {
  return reply
    .code(result.status)
    .header('idempotent-replayed', String(result.replayed))
    .send(schema.parse(result.body));
}

const Items = {
  catalog: ItemsOf(CatalogItemView),
  customers: ItemsOf(CustomerProfileView),
  orders: ItemsOf(OrderView),
  resources: ItemsOf(ResourceView),
};
const Slots = ItemsOf(SlotView);
const Bookings = ItemsOf(BookingView);
const Notifications = ItemsOf(NotificationView);

/** The F3 routes behind the F2 production entitlement gate. This is what `server.ts` mounts. */
export function productionBusinessModules(
  options: Omit<BusinessModuleOptions, 'entitlements'> = {},
): ModuleRegistration[] {
  return businessModules({ ...options, entitlements: productionEntitlementGate });
}

export function businessModules(options: BusinessModuleOptions): ModuleRegistration[] {
  return [
    {
      name: 'operations',
      routes: async (scope, host) => {
        const d = deps(host, options);
        scope.get('/settings', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(OperationsSettingsView.parse(await getSettings(d, actor)));
        });
        scope.put('/settings', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = OperationsSettingsRequest.parse(request.body);
          return sendResult(reply, OperationsSettingsView, await configureOperations(d, actor, body, meta));
        });
        scope.put('/opening-hours', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = OpeningHoursRequest.parse(request.body);
          return sendResult(reply, OpeningHoursView, await setOpeningHours(d, actor, body, meta));
        });
        return Promise.resolve();
      },
    },
    {
      name: 'catalog',
      routes: async (scope, host) => {
        const d = deps(host, options);
        scope.get('/items', async (request, reply) => {
          const actor = await actorOf(host, request);
          const query = CatalogListQuery.parse(request.query);
          const items = await catalog.listCatalog(
            d,
            actor,
            defined({ kind: query.kind, includeInactive: query.includeInactive === 'true' }),
          );
          return reply.send(Items.catalog.parse({ items }));
        });
        scope.post('/items', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = CreateCatalogItemRequest.parse(request.body);
          return sendResult(reply, CatalogItemView, await catalog.createCatalogItem(d, actor, defined(body), meta));
        });
        scope.patch('/items/:itemId', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const { itemId } = ModuleIdParams('itemId').parse(request.params);
          const body = UpdateCatalogItemRequest.parse(request.body);
          return sendResult(
            reply,
            CatalogItemView,
            await catalog.updateCatalogItem(d, actor, { itemId, ...body }, meta),
          );
        });
        return Promise.resolve();
      },
    },
    {
      name: 'customers',
      routes: async (scope, host) => {
        const d = deps(host, options);
        scope.get('/me', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(MyProfileResponse.parse({ profile: await customers.getMyProfile(d, actor) }));
        });
        scope.put('/me', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = ProfileRequest.parse(request.body);
          return sendResult(reply, CustomerProfileView, await customers.ensureMyProfile(d, actor, defined(body), meta));
        });
        scope.get('/', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(Items.customers.parse({ items: await customers.listCustomers(d, actor) }));
        });
        scope.post('/', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = ProfileRequest.parse(request.body);
          return sendResult(reply, CustomerProfileView, await customers.createCustomer(d, actor, defined(body), meta));
        });
        return Promise.resolve();
      },
    },
    {
      name: 'orders',
      routes: async (scope, host) => {
        const d = deps(host, options);
        scope.post('/', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = PlaceOrderRequest.parse(request.body);
          return sendResult(reply, OrderView, await orders.placeOrder(d, actor, defined(body), meta));
        });
        scope.get('/', async (request, reply) => {
          const actor = await actorOf(host, request);
          const query = OrderListQuery.parse(request.query);
          const items = await orders.listOrders(d, actor, defined({ statuses: query.status, limit: query.limit }));
          return reply.send(Items.orders.parse({ items }));
        });
        scope.get('/mine', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(Items.orders.parse({ items: await orders.listMyOrders(d, actor) }));
        });
        scope.get('/:orderId', async (request, reply) => {
          const actor = await actorOf(host, request);
          const { orderId } = ModuleIdParams('orderId').parse(request.params);
          return reply.send(OrderView.parse(await orders.getOrder(d, actor, orderId)));
        });
        scope.get('/:orderId/timeline', async (request, reply) => {
          const actor = await actorOf(host, request);
          const { orderId } = ModuleIdParams('orderId').parse(request.params);
          return reply.send(OrderTimeline.parse({ items: await orders.getOrderTimeline(d, actor, orderId) }));
        });
        scope.post('/:orderId/transitions', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const { orderId } = ModuleIdParams('orderId').parse(request.params);
          const body = OrderTransitionRequest.parse(request.body);
          return sendResult(
            reply,
            OrderView,
            await orders.transitionOrder(d, actor, defined({ orderId, ...body }), meta),
          );
        });
        return Promise.resolve();
      },
    },
    {
      name: 'booking',
      routes: async (scope, host) => {
        const d = deps(host, options);
        scope.get('/resources', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(Items.resources.parse({ items: await booking.listResources(d, actor) }));
        });
        scope.post('/resources', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = CreateResourceRequest.parse(request.body);
          return sendResult(reply, ResourceView, await booking.createResource(d, actor, body, meta));
        });
        scope.get('/availability', async (request, reply) => {
          const actor = await actorOf(host, request);
          const query = AvailabilityQuery.parse(request.query);
          const slots = await booking.getAvailability(d, actor, {
            resourceId: query.resourceId,
            serviceId: query.serviceId,
            localDate: query.date,
          });
          return reply.send(Slots.parse({ items: slots }));
        });
        scope.get('/calendar', async (request, reply) => {
          const actor = await actorOf(host, request);
          const query = CalendarQuery.parse(request.query);
          return reply.send(Bookings.parse({ items: await booking.listCalendar(d, actor, defined(query)) }));
        });
        scope.post('/bookings', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const body = BookRequest.parse(request.body);
          return sendResult(reply, BookingView, await booking.book(d, actor, defined(body), meta));
        });
        scope.get('/bookings/mine', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(Bookings.parse({ items: await booking.listMyBookings(d, actor) }));
        });
        scope.get('/bookings/:bookingId', async (request, reply) => {
          const actor = await actorOf(host, request);
          const { bookingId } = ModuleIdParams('bookingId').parse(request.params);
          return reply.send(BookingView.parse(await booking.getBooking(d, actor, bookingId)));
        });
        scope.post('/bookings/:bookingId/reschedule', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const { bookingId } = ModuleIdParams('bookingId').parse(request.params);
          const body = RescheduleRequest.parse(request.body);
          return sendResult(reply, BookingView, await booking.reschedule(d, actor, { bookingId, ...body }, meta));
        });
        scope.post('/bookings/:bookingId/cancel', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const { bookingId } = ModuleIdParams('bookingId').parse(request.params);
          const body = CancelBookingRequest.parse(request.body);
          return sendResult(
            reply,
            BookingView,
            await booking.cancelBooking(d, actor, defined({ bookingId, ...body }), meta),
          );
        });
        scope.post('/bookings/:bookingId/close', async (request, reply) => {
          const { actor, meta } = await writer(host, request);
          const { bookingId } = ModuleIdParams('bookingId').parse(request.params);
          const body = CloseBookingRequest.parse(request.body);
          return sendResult(reply, BookingView, await booking.closeBooking(d, actor, { bookingId, ...body }, meta));
        });
        return Promise.resolve();
      },
    },
    {
      name: 'notifications',
      routes: async (scope, host) => {
        const d = deps(host, options);
        scope.get('/mine', async (request, reply) => {
          const actor = await actorOf(host, request);
          return reply.send(Notifications.parse({ items: await listMyNotifications(d, actor) }));
        });
        return Promise.resolve();
      },
    },
  ];
}
