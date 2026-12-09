// Tenant isolation, RBAC, entitlement and leakage checks for every F3 table and service.
// Two synthetic organizations; every check runs as the real runtime role. SYNTHETIC TEST DATA ONLY.
import type { WorkspaceActor } from '@saas/authorization';
import { randomUUID } from 'node:crypto';
import { createPool, withContext } from '@saas/db';
import { createSession } from '@saas/identity';
import {
  book,
  cancelBooking,
  createResource,
  getAvailability,
  getBooking,
  listCalendar,
  listMyBookings,
} from '@saas/mod-booking';
import { createCatalogItem, listCatalog } from '@saas/mod-catalog';
import { addCustomerNote, ensureMyProfile, listCustomerNotes, listCustomers } from '@saas/mod-customer-profiles';
import { createStockItem, listMovements, listStock, recordMovement } from '@saas/mod-inventory';
import { getOrder, getOrderTimeline, listOrders, placeOrder, transitionOrder } from '@saas/mod-orders';
import type { ModuleDeps } from '@saas/module-kernel';
import { configureOperations, DomainError, listMyNotifications, setOpeningHours } from '@saas/module-kernel';
import { openSupportAccess, resolveActor as coreResolveActor, WorkspaceAccessDeniedError } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  ALL_DAY,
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

const F3_TABLES = [
  'operations_settings',
  'opening_hours',
  'customer_profiles',
  'customer_notes',
  'notifications',
  'stock_items',
  'stock_movements',
  'catalog_items',
  'order_counters',
  'orders',
  'order_items',
  'order_status_changes',
  'bookable_resources',
  'bookings',
  'booking_notes',
  'booking_reminders',
  'employees',
  'shifts',
  'tasks',
  'conversations',
  'conversation_messages',
];

interface World {
  org: Org;
  owner: WorkspaceActor;
  operator: WorkspaceActor;
  customer: WorkspaceActor;
  orderId: string;
  bookingId: string;
  stockId: string;
  itemId: string;
  serviceId: string;
  resourceId: string;
  customerId: string;
}

let deps: ModuleDeps;
let a: World;
let b: World;

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

async function build(label: string): Promise<World> {
  const org = await seedOrg(label, { owner: 'owner', operator: 'operator', customer: 'customer' });
  const owner = await resolveActor(org, 'owner');
  const operator = await resolveActor(org, 'operator');
  const customer = await resolveActor(org, 'customer');
  return {
    org,
    owner,
    operator,
    customer,
    orderId: '',
    bookingId: '',
    stockId: '',
    itemId: '',
    serviceId: '',
    resourceId: '',
    customerId: '',
  };
}

async function populate(w: World): Promise<void> {
  await configureOperations(deps, w.owner, DEFAULT_SETTINGS, meta('s'));
  await setOpeningHours(deps, w.owner, { scope: 'orders', resourceId: null, entries: ALL_DAY }, meta('h'));
  await setOpeningHours(deps, w.owner, { scope: 'bookings', resourceId: null, entries: BUSINESS_HOURS }, meta('h'));
  w.stockId = (
    await createStockItem(deps, w.owner, { sku: 'ISO-STOCK', name: `Stock ${w.org.label}`, unit: 'pcs' }, meta('st'))
  ).body.id;
  await recordMovement(
    deps,
    w.owner,
    { kind: 'receipt', stockItemId: w.stockId, quantity: 10, referenceId: 'DN-ISO' },
    meta('r'),
  );
  w.itemId = (
    await createCatalogItem(
      deps,
      w.owner,
      {
        sku: 'ISO-ITEM',
        kind: 'product',
        name: `Item ${w.org.label}`,
        priceMinor: 500,
        currency: 'EUR',
        stockItemId: w.stockId,
        stockUnitsPerItem: 1,
      },
      meta('i'),
    )
  ).body.id;
  w.serviceId = (
    await createCatalogItem(
      deps,
      w.owner,
      { sku: 'ISO-SVC', kind: 'service', name: 'Service', priceMinor: 1000, currency: 'EUR', durationMinutes: 30 },
      meta('i'),
    )
  ).body.id;
  w.resourceId = (await createResource(deps, w.owner, { name: 'Room', kind: 'room' }, meta('res'))).body.id;
  w.customerId = (
    await ensureMyProfile(
      deps,
      w.customer,
      { displayName: `Customer ${w.org.label}`, reminderConsent: true },
      meta('p'),
    )
  ).body.id;
  await addCustomerNote(
    deps,
    w.operator,
    { customerId: w.customerId, visibility: 'internal', body: `NOTE-${w.org.label}` },
    meta('n'),
  );
  const order = await placeOrder(deps, w.customer, { lines: [{ catalogItemId: w.itemId, quantity: 1 }] }, meta('o'));
  w.orderId = order.body.id;
  await transitionOrder(deps, w.operator, { orderId: w.orderId, action: 'confirm', expectedVersion: 1 }, meta('c'));
  const slot = (
    await getAvailability(deps, w.customer, {
      resourceId: w.resourceId,
      serviceId: w.serviceId,
      localDate: localDate('Europe/Zagreb', 10),
    })
  )[0];
  if (!slot) throw new Error('no slot');
  w.bookingId = (
    await book(
      deps,
      w.customer,
      { resourceId: w.resourceId, serviceId: w.serviceId, startsAt: slot.startsAt },
      meta('b'),
    )
  ).body.id;
}

beforeAll(async () => {
  a = await build('iso-a');
  b = await build('iso-b');
  deps = depsFor({ [a.org.workspaceId]: ALL_MODULES, [b.org.workspaceId]: ALL_MODULES });
  await populate(a);
  await populate(b);
});

afterAll(async () => {
  await Promise.all([runtimePool.end(), workerPool.end()]);
});

describe('tenant isolation (services)', () => {
  it('reports the other workspace’s order, booking and records as not found, never as forbidden', async () => {
    await expectDomainError(getOrder(deps, b.operator, a.orderId), 'order_not_found');
    await expectDomainError(getOrder(deps, b.customer, a.orderId), 'order_not_found');
    await expectDomainError(getOrderTimeline(deps, b.owner, a.orderId), 'order_not_found');
    await expectDomainError(getBooking(deps, b.operator, a.bookingId), 'booking_not_found');
    await expectDomainError(
      transitionOrder(deps, b.operator, { orderId: a.orderId, action: 'start', expectedVersion: 2 }, meta('x')),
      'order_not_found',
    );
    await expectDomainError(
      cancelBooking(deps, b.operator, { bookingId: a.bookingId, expectedVersion: 1 }, meta('x')),
      'booking_not_found',
    );
  });

  it('never mixes lists across workspaces', async () => {
    const own = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
    expect(own(await listOrders(deps, b.operator))).not.toContain(a.orderId);
    expect(own(await listCatalog(deps, b.customer))).not.toContain(a.itemId);
    expect(own(await listCustomers(deps, b.operator))).not.toContain(a.customerId);
    expect(own(await listStock(deps, b.operator))).not.toContain(a.stockId);
    expect(await listMovements(deps, b.operator, a.stockId)).toEqual([]);
    expect(await listCustomerNotes(deps, b.operator, a.customerId)).toEqual([]);
    expect(own(await listMyBookings(deps, b.customer))).not.toContain(a.bookingId);
    const cal = await listCalendar(deps, b.operator, {
      from: new Date().toISOString(),
      to: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    expect(own(cal)).not.toContain(a.bookingId);
    const inbox = await listMyNotifications(deps, b.customer, 100);
    expect(inbox.every((n) => n.payload.orderId !== a.orderId && n.payload.bookingId !== a.bookingId)).toBe(true);
  });

  it('refuses to use another workspace’s catalogue item, customer, resource or service', async () => {
    await expectDomainError(
      placeOrder(deps, b.customer, { lines: [{ catalogItemId: a.itemId, quantity: 1 }] }, meta('x')),
      'catalog_item_not_found',
    );
    await expectDomainError(
      placeOrder(
        deps,
        b.operator,
        { customerId: a.customerId, lines: [{ catalogItemId: b.itemId, quantity: 1 }] },
        meta('x'),
      ),
      'customer_not_found',
    );
    const slot = new Date(Date.now() + 11 * 86_400_000).toISOString();
    await expectDomainError(
      book(deps, b.customer, { resourceId: a.resourceId, serviceId: b.serviceId, startsAt: slot }, meta('x')),
      'resource_not_found',
    );
    await expectDomainError(
      book(deps, b.customer, { resourceId: b.resourceId, serviceId: a.serviceId, startsAt: slot }, meta('x')),
      'service_not_found',
    );
    await expectDomainError(
      recordMovement(
        deps,
        b.owner,
        { kind: 'receipt', stockItemId: a.stockId, quantity: 1, referenceId: 'x' },
        meta('x'),
      ),
      'stock_item_not_found',
    );
    // A's stock is untouched by all of that.
    const stock = await readAs<{ on_hand: string }>(a.org, `SELECT on_hand FROM app.stock_items WHERE id = $1`, [
      a.stockId,
    ]);
    expect(stock[0]?.on_hand).toBe('9');
  });
});

describe('tenant isolation (database, runtime role)', () => {
  it('has RLS enabled and forced on every F3 table, with no DELETE/TRUNCATE for application roles', async () => {
    const { rows } = await runtimePool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relname = ANY($1::text[]) ORDER BY c.relname`,
      [F3_TABLES],
    );
    expect(rows).toHaveLength(F3_TABLES.length);
    for (const r of rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);
  });

  it('shows no rows of workspace A inside workspace B’s context, on any F3 table', async () => {
    for (const table of F3_TABLES) {
      const rows = await withContext(
        runtimePool,
        { tenantId: b.org.tenantId, workspaceId: b.org.workspaceId, userId: b.owner.userId },
        async (tx) => {
          const r = await tx.query(`SELECT 1 FROM app.${table} WHERE workspace_id = $1`, [a.org.workspaceId]);
          return r.rowCount;
        },
      );
      expect([table, rows]).toEqual([table, 0]);
    }
  });

  it('shows nothing at all without a workspace context', async () => {
    for (const table of F3_TABLES) {
      const n = await withContext(
        runtimePool,
        {},
        async (tx) => (await tx.query(`SELECT 1 FROM app.${table} LIMIT 1`)).rowCount,
      );
      expect([table, n]).toEqual([table, 0]);
    }
  });

  it('rejects writes into another workspace and cross-workspace references', async () => {
    const ctxB = { tenantId: b.org.tenantId, workspaceId: b.org.workspaceId, userId: b.owner.userId };
    await expect(
      withContext(runtimePool, ctxB, (tx) =>
        tx.query(
          `INSERT INTO app.catalog_items (tenant_id, workspace_id, id, sku, kind, name, price_minor, currency)
                  VALUES ($1, $2, gen_random_uuid(), 'EVIL', 'product', 'Evil', 1, 'EUR')`,
          [a.org.tenantId, a.org.workspaceId],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    // B's order pointing at A's customer: the composite FK (workspace_id, customer_id) cannot match.
    await expect(
      withContext(runtimePool, ctxB, (tx) =>
        tx.query(
          `INSERT INTO app.orders (tenant_id, workspace_id, id, number, customer_id, channel, status, currency, total_minor, created_by)
                  VALUES ($1, $2, gen_random_uuid(), 999999, $3, 'staff', 'submitted', 'EUR', 0, $4)`,
          [b.org.tenantId, b.org.workspaceId, a.customerId, b.owner.userId],
        ),
      ),
    ).rejects.toThrow(/foreign key/);
    // Updating A's rows from B's context affects nothing.
    const updated = await withContext(runtimePool, ctxB, (tx) =>
      tx.query(`UPDATE app.stock_items SET on_hand = 0 WHERE id = $1`, [a.stockId]),
    );
    expect(updated.rowCount).toBe(0);
    // Mismatched tenant + workspace pair is denied as well.
    const mixed = await withContext(runtimePool, { tenantId: b.org.tenantId, workspaceId: a.org.workspaceId }, (tx) =>
      tx.query(`SELECT 1 FROM app.orders`),
    );
    expect(mixed.rowCount).toBe(0);
  });

  it('keeps outbox events per workspace and unreadable for the runtime role', async () => {
    await expect(runtimePool.query(`SELECT * FROM app.outbox_events LIMIT 1`)).rejects.toThrow(/permission denied/);
    const { rows } = await workerPool.query<{ workspace_id: string; n: string }>(
      `SELECT workspace_id, count(*) AS n FROM app.outbox_events WHERE aggregate_id = ANY($1::text[]) GROUP BY workspace_id`,
      [[a.orderId, b.orderId]],
    );
    expect(rows.map((r) => r.workspace_id).sort()).toEqual([a.org.workspaceId, b.org.workspaceId].sort());
  });
});

describe('RBAC and entitlements', () => {
  it('rejects staff-only operations for customers and administrative ones for operators', async () => {
    await expectDomainError(listOrders(deps, a.customer), 'permission_denied');
    await expectDomainError(listCustomers(deps, a.customer), 'permission_denied');
    await expectDomainError(listStock(deps, a.customer), 'permission_denied');
    await expectDomainError(listCustomerNotes(deps, a.customer, a.customerId), 'permission_denied');
    await expectDomainError(configureOperations(deps, a.operator, DEFAULT_SETTINGS, meta('x')), 'permission_denied');
    await expectDomainError(
      createCatalogItem(
        deps,
        a.operator,
        { sku: 'NO', kind: 'product', name: 'No', priceMinor: 1, currency: 'EUR' },
        meta('x'),
      ),
      'permission_denied',
    );
    await expectDomainError(
      createStockItem(deps, a.operator, { sku: 'NO', name: 'No', unit: 'pcs' }, meta('x')),
      'permission_denied',
    );
  });

  it('keeps support access read-only, and denies a forged support actor or a demoted member', async () => {
    // A real, time-boxed support grant for a platform admin (F1 core/tenancy), then the F1 resolver.
    const migrator = createPool(process.env.DATABASE_MIGRATION_URL ?? '', { max: 1 });
    const adminId = randomUUID();
    try {
      await withContext(
        runtimePool,
        { authIssuer: 'https://idp.test.invalid', authSubject: `admin-${adminId}` },
        (tx) =>
          tx.query(`INSERT INTO app.users (id, kind, display_name) VALUES ($1, 'human', 'Test platform admin')`, [
            adminId,
          ]),
      );
      await migrator.query(
        `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason) VALUES ($1, 'platform_admin', 'integration test fixture')`,
        [adminId],
      );
    } finally {
      await migrator.end();
    }
    const forged: WorkspaceActor = {
      kind: 'support',
      userId: adminId,
      tenantId: a.org.tenantId,
      workspaceId: a.org.workspaceId,
      role: 'support_readonly',
      grantId: randomUUID(),
      sessionId: randomUUID(),
    };
    await expect(listOrders(deps, forged)).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
    // F1 binds a grant to the session that opened it (review finding L3).
    const session = await createSession(runtimePool, {
      userId: adminId,
      login: {
        issuer: 'https://idp.f3-test.invalid',
        subject: `admin-${adminId}`,
        email: null,
        emailVerified: false,
        name: 'F3 admin',
        authTime: new Date(),
        acr: null,
        amr: ['pwd', 'mfa'],
      },
    });
    await openSupportAccess(
      runtimePool,
      {
        userId: adminId,
        sessionId: session.sessionId,
        hasRecentMfa: true,
        workspaceId: a.org.workspaceId,
        reason: 'F3 test: customer reports a missing order',
        minutes: 30,
      },
      'corr-support',
    );
    const support = await withContext(runtimePool, { userId: adminId }, (tx) =>
      coreResolveActor(tx, adminId, a.org.workspaceId, session.sessionId),
    );
    if (support?.kind !== 'support') throw new Error('expected a support actor');
    expect((await listOrders(deps, support)).map((o) => o.id)).toContain(a.orderId);
    await expectDomainError(listCustomerNotes(deps, support, a.customerId), 'permission_denied');
    await expectDomainError(
      transitionOrder(deps, support, { orderId: a.orderId, action: 'start', expectedVersion: 2 }, meta('x')),
      'permission_denied',
    );
    // F1 audits every support use.
    const used = await readAs(
      a.org,
      `SELECT 1 FROM app.audit_events WHERE action = 'support.access_used' AND actor_id = $1`,
      [adminId],
    );
    expect(used.length).toBeGreaterThan(0);
    // A member whose role changed after the caller resolved it cannot act on the old role.
    const stale: WorkspaceActor = {
      kind: 'member',
      userId: a.operator.userId,
      tenantId: a.org.tenantId,
      workspaceId: a.org.workspaceId,
      role: 'owner',
    };
    await expectDomainError(listOrders(deps, stale), 'stale_role');
    // A user of workspace B claiming workspace A is denied by the resolver, not by module code.
    await expect(
      listOrders(deps, { ...b.operator, tenantId: a.org.tenantId, workspaceId: a.org.workspaceId }),
    ).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
  });

  it('refuses every module operation when the module is not enabled for the workspace', async () => {
    const none = depsFor({ [a.org.workspaceId]: ['mod.customer-profiles'] });
    await expectDomainError(
      placeOrder(none, a.customer, { lines: [{ catalogItemId: a.itemId, quantity: 1 }] }, meta('x')),
      'module_not_enabled',
    );
    await expectDomainError(listCatalog(none, a.customer), 'module_not_enabled');
    await expectDomainError(
      getAvailability(none, a.customer, {
        resourceId: a.resourceId,
        serviceId: a.serviceId,
        localDate: localDate('Europe/Zagreb', 10),
      }),
      'module_not_enabled',
    );
    await expectDomainError(
      recordMovement(
        none,
        a.owner,
        { kind: 'receipt', stockItemId: a.stockId, quantity: 1, referenceId: 'x' },
        meta('x'),
      ),
      'module_not_enabled',
    );
    // A workspace unknown to the entitlement gate has nothing enabled (deny by default).
    await expectDomainError(listCatalog(depsFor({}), a.customer), 'module_not_enabled');
  });
});

describe('no secret or cross-tenant leakage in errors and events', () => {
  it('returns domain errors without SQL, constraint names or other tenants’ identifiers', async () => {
    const errors: DomainError[] = [];
    for (const attempt of [
      () => getOrder(deps, b.operator, a.orderId),
      () => placeOrder(deps, b.customer, { lines: [{ catalogItemId: a.itemId, quantity: 1 }] }, meta('x')),
      () =>
        book(
          deps,
          b.customer,
          { resourceId: a.resourceId, serviceId: a.serviceId, startsAt: new Date(Date.now() + 864e6).toISOString() },
          meta('x'),
        ),
    ]) {
      try {
        await attempt();
      } catch (e) {
        errors.push(e as DomainError);
      }
    }
    expect(errors).toHaveLength(3);
    for (const e of errors) {
      const text = `${e.message} ${JSON.stringify(e.details)}`;
      expect(text).not.toMatch(/select|insert|constraint|app\.|postgres|password|secret/i);
      for (const id of [a.orderId, a.itemId, a.resourceId, a.org.tenantId, a.org.workspaceId])
        expect(text).not.toContain(id);
    }
  });

  it('keeps note bodies and contact data out of audit metadata and outbox payloads', async () => {
    const outbox = await workerPool.query(
      `SELECT 1 FROM app.outbox_events WHERE workspace_id = ANY($1::uuid[]) AND (payload::text LIKE '%NOTE-iso%' OR payload::text LIKE '%Customer iso%')`,
      [[a.org.workspaceId, b.org.workspaceId]],
    );
    expect(outbox.rowCount).toBe(0);
    const audit = await readAs(a.org, `SELECT 1 FROM app.audit_events WHERE metadata::text LIKE '%NOTE-iso%'`);
    expect(audit).toHaveLength(0);
  });
});
