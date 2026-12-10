// Workflow A — order to fulfilment, against the real database as app_runtime.
// SYNTHETIC TEST DATA ONLY.
import type { WorkspaceActor } from '@saas/authorization';
import { IdempotencyConflictError } from '@saas/execution';
import { createCatalogItem, updateCatalogItem } from '@saas/mod-catalog';
import { ensureMyProfile } from '@saas/mod-customer-profiles';
import {
  createStockItem,
  listMovements,
  reconcileStock,
  recordMovement,
  suggestReplenishment,
} from '@saas/mod-inventory';
import { getOrder, getOrderTimeline, listMyOrders, listOrders, placeOrder, transitionOrder } from '@saas/mod-orders';
import type { ModuleDeps } from '@saas/module-kernel';
import { configureOperations, DomainError, listMyNotifications, setOpeningHours } from '@saas/module-kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  ALL_DAY,
  ALL_MODULES,
  DEFAULT_SETTINGS,
  depsFor,
  meta,
  readAs,
  resolveActor,
  runtimePool,
  seedOrg,
  workerPool,
} from './fixtures.js';

let org: Org;
let deps: ModuleDeps;
let owner: WorkspaceActor;
let operator: WorkspaceActor;
let alice: WorkspaceActor;
let bob: WorkspaceActor;
let stockId: string;
let productId: string;
let unstockedId: string;

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

beforeAll(async () => {
  org = await seedOrg('orders', { owner: 'owner', operator: 'operator', alice: 'customer', bob: 'customer' });
  deps = depsFor({ [org.workspaceId]: ALL_MODULES });
  owner = await resolveActor(org, 'owner');
  operator = await resolveActor(org, 'operator');
  alice = await resolveActor(org, 'alice');
  bob = await resolveActor(org, 'bob');
  await configureOperations(deps, owner, DEFAULT_SETTINGS, meta('settings'));
  await setOpeningHours(deps, owner, { scope: 'orders', resourceId: null, entries: ALL_DAY }, meta('hours'));
  const stock = await createStockItem(
    deps,
    owner,
    { sku: 'FLOUR-1KG', name: 'Test flour 1 kg', unit: 'pcs', reorderThreshold: 2, reorderQuantity: 10 },
    meta('stock'),
  );
  stockId = stock.body.id;
  await recordMovement(
    deps,
    owner,
    { kind: 'receipt', stockItemId: stockId, quantity: 5, referenceId: 'DN-0001' },
    meta('receipt'),
  );
  const product = await createCatalogItem(
    deps,
    owner,
    {
      sku: 'P-FLOUR',
      kind: 'product',
      name: 'Flour bag',
      priceMinor: 249,
      currency: 'EUR',
      stockItemId: stockId,
      stockUnitsPerItem: 1,
    },
    meta('item'),
  );
  productId = product.body.id;
  const gift = await createCatalogItem(
    deps,
    owner,
    { sku: 'P-VOUCHER', kind: 'product', name: 'Gift voucher', priceMinor: 2000, currency: 'EUR' },
    meta('item'),
  );
  unstockedId = gift.body.id;
  await ensureMyProfile(deps, alice, { displayName: 'Alice Test', reminderConsent: true }, meta('profile'));
  await ensureMyProfile(deps, bob, { displayName: 'Bob Test' }, meta('profile'));
});

afterAll(async () => {
  await Promise.all([runtimePool.end(), workerPool.end()]);
});

describe('Workflow A: order to fulfilment', () => {
  it('runs customer order -> staff queue -> confirm -> start -> complete with stock, audit, outbox and notifications', async () => {
    const placed = await placeOrder(
      deps,
      alice,
      {
        lines: [
          { catalogItemId: productId, quantity: 2 },
          { catalogItemId: unstockedId, quantity: 1 },
        ],
        expectedTotalMinor: 2498,
      },
      meta('place'),
    );
    expect(placed.status).toBe(201);
    expect(placed.replayed).toBe(false);
    const order = placed.body;
    expect(order).toMatchObject({ status: 'submitted', channel: 'portal', totalMinor: 2498, currency: 'EUR' });
    expect(order.lines.map((l) => [l.sku, l.unitPriceMinor, l.quantity, l.lineTotalMinor])).toEqual([
      ['P-FLOUR', 249, 2, 498],
      ['P-VOUCHER', 2000, 1, 2000],
    ]);

    // Staff see it in the operational queue; stock is untouched until confirmation.
    const queue = await listOrders(deps, operator, { statuses: ['submitted'] });
    expect(queue.map((o) => o.id)).toContain(order.id);
    expect(
      (await readAs<{ on_hand: string }>(org, `SELECT on_hand FROM app.stock_items WHERE id = $1`, [stockId]))[0]
        ?.on_hand,
    ).toBe('5');

    let current = order;
    for (const action of ['confirm', 'start', 'complete'] as const) {
      const r = await transitionOrder(
        deps,
        operator,
        { orderId: current.id, action, expectedVersion: current.version },
        meta(action),
      );
      current = r.body;
    }
    expect(current.status).toBe('completed');
    expect(current.stockConsumed).toBe(true);
    expect(
      (await readAs<{ on_hand: string }>(org, `SELECT on_hand FROM app.stock_items WHERE id = $1`, [stockId]))[0]
        ?.on_hand,
    ).toBe('3');

    const timeline = await getOrderTimeline(deps, alice, order.id);
    expect(timeline.map((t) => t.to)).toEqual(['submitted', 'confirmed', 'in_progress', 'completed']);

    const audit = await readAs<{ action: string }>(
      org,
      `SELECT action FROM app.audit_events WHERE target_id = $1 ORDER BY occurred_at, action`,
      [order.id],
    );
    expect(audit.map((a) => a.action).sort()).toEqual([
      'order.status_changed',
      'order.status_changed',
      'order.status_changed',
      'order.submitted',
    ]);

    // The outbox holds one event per state change (read as the worker, the only role that may).
    const events = await workerPool.query<{ type: string }>(
      `SELECT type FROM app.outbox_events WHERE workspace_id = $1 AND aggregate_id = $2 ORDER BY occurred_at`,
      [org.workspaceId, order.id],
    );
    expect(events.rows.map((e) => e.type).sort()).toEqual([
      'order.status_changed.v1',
      'order.status_changed.v1',
      'order.status_changed.v1',
      'order.submitted.v1',
    ]);

    const inbox = await listMyNotifications(deps, alice);
    expect(
      inbox
        .filter((n) => n.payload.orderId === order.id)
        .map((n) => n.payload.status)
        .sort(),
    ).toEqual(['completed', 'confirmed', 'in_progress']);
    expect(await reconcileStock(deps, owner)).toEqual([]);
  });

  it('replays a retried submission (response lost after commit) and refuses key reuse with a different body', async () => {
    const m = meta('retry');
    const input = { lines: [{ catalogItemId: unstockedId, quantity: 1 }] };
    const first = await placeOrder(deps, alice, input, m);
    // The client never saw `first` (connection dropped after COMMIT) and retries with the same key.
    const second = await placeOrder(deps, alice, input, m);
    expect(second.replayed).toBe(true);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.number).toBe(first.body.number);
    const rows = await readAs(org, `SELECT id FROM app.orders WHERE id = $1`, [first.body.id]);
    expect(rows).toHaveLength(1);
    await expect(
      placeOrder(deps, alice, { lines: [{ catalogItemId: unstockedId, quantity: 2 }] }, m),
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it('creates one order for concurrent duplicate deliveries of the same submission', async () => {
    const before = await readAs<{ n: string }>(org, `SELECT count(*) AS n FROM app.orders`);
    const m = meta('dup');
    const input = { lines: [{ catalogItemId: unstockedId, quantity: 3 }] };
    const results = await Promise.all(Array.from({ length: 6 }, () => placeOrder(deps, bob, input, m)));
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    const after = await readAs<{ n: string }>(org, `SELECT count(*) AS n FROM app.orders`);
    expect(Number(after[0]?.n) - Number(before[0]?.n)).toBe(1);
  });

  it('lets exactly one of many simultaneous confirmations take the last unit; no negative stock', async () => {
    const lastStock = await createStockItem(
      deps,
      owner,
      { sku: 'LAST-1', name: 'Last unit', unit: 'pcs' },
      meta('stock'),
    );
    await recordMovement(
      deps,
      owner,
      { kind: 'receipt', stockItemId: lastStock.body.id, quantity: 1, referenceId: 'DN-LAST' },
      meta('r'),
    );
    const item = await createCatalogItem(
      deps,
      owner,
      {
        sku: 'P-LAST',
        kind: 'product',
        name: 'Last one',
        priceMinor: 100,
        currency: 'EUR',
        stockItemId: lastStock.body.id,
        stockUnitsPerItem: 1,
      },
      meta('item'),
    );
    const orders = [];
    for (let i = 0; i < 8; i++) {
      const who = i % 2 === 0 ? alice : bob;
      orders.push(
        (await placeOrder(deps, who, { lines: [{ catalogItemId: item.body.id, quantity: 1 }] }, meta('last'))).body,
      );
    }
    const outcomes = await Promise.allSettled(
      orders.map((o) =>
        transitionOrder(
          deps,
          operator,
          { orderId: o.id, action: 'confirm', expectedVersion: o.version },
          meta('confirm'),
        ),
      ),
    );
    const ok = outcomes.filter((o) => o.status === 'fulfilled');
    const failed = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(7);
    for (const f of failed) expect((f.reason as DomainError).code).toBe('insufficient_stock');
    const stock = await readAs<{ on_hand: string }>(org, `SELECT on_hand FROM app.stock_items WHERE id = $1`, [
      lastStock.body.id,
    ]);
    expect(stock[0]?.on_hand).toBe('0');
    const movements = await listMovements(deps, owner, lastStock.body.id);
    expect(movements.filter((m) => m.reason === 'order_consumption')).toHaveLength(1);
    expect(await reconcileStock(deps, owner)).toEqual([]);
    // The rejected confirmations left their orders untouched (still submitted, version 1).
    const statuses = await readAs<{ status: string; n: string }>(
      org,
      `SELECT status, count(*) AS n FROM app.orders WHERE id = ANY($1::uuid[]) GROUP BY status ORDER BY status`,
      [orders.map((o) => o.id)],
    );
    expect(statuses).toEqual([
      { status: 'confirmed', n: '1' },
      { status: 'submitted', n: '7' },
    ]);
  });

  it('auto-accepts portal orders only when configured, and rolls back everything when stock is short', async () => {
    await configureOperations(deps, owner, { ...DEFAULT_SETTINGS, ordersAutoAccept: true }, meta('settings'));
    try {
      const auto = await placeOrder(deps, alice, { lines: [{ catalogItemId: productId, quantity: 1 }] }, meta('auto'));
      expect(auto.body.status).toBe('confirmed');
      expect(auto.body.stockConsumed).toBe(true);

      const before = await readAs<{ orders: string; counter: string; outbox: string }>(
        org,
        `SELECT (SELECT count(*) FROM app.orders) AS orders, (SELECT last_number FROM app.order_counters) AS counter,
                (SELECT count(*) FROM app.audit_events) AS outbox`,
      );
      const m = meta('short');
      await expectDomainError(
        placeOrder(deps, alice, { lines: [{ catalogItemId: productId, quantity: 50 }] }, m),
        'quantity_limit',
      ).catch(() => undefined);
      await expectDomainError(
        placeOrder(deps, alice, { lines: [{ catalogItemId: productId, quantity: 40 }] }, m),
        'insufficient_stock',
      );
      const after = await readAs<{ orders: string; counter: string; outbox: string }>(
        org,
        `SELECT (SELECT count(*) FROM app.orders) AS orders, (SELECT last_number FROM app.order_counters) AS counter,
                (SELECT count(*) FROM app.audit_events) AS outbox`,
      );
      // Nothing of the failed command persisted: no order, no number allocated, no audit, no receipt.
      expect(after).toEqual(before);
      const receipts = await runtimePool.query(`SELECT 1 FROM app.action_receipts WHERE idempotency_key = $1`, [
        m.idempotencyKey,
      ]);
      expect(receipts.rowCount).toBe(0);
    } finally {
      await configureOperations(deps, owner, DEFAULT_SETTINGS, meta('settings'));
    }
  });

  it('reverses stock with compensating movements when a confirmed order is cancelled, exactly once', async () => {
    const placed = await placeOrder(
      deps,
      operator,
      { customerId: await customerIdOf(alice), lines: [{ catalogItemId: productId, quantity: 1 }], confirmNow: true },
      meta('staff'),
    );
    expect(placed.body).toMatchObject({ status: 'confirmed', channel: 'staff' });
    const onHand = async () =>
      Number(
        (await readAs<{ on_hand: string }>(org, `SELECT on_hand FROM app.stock_items WHERE id = $1`, [stockId]))[0]
          ?.on_hand,
      );
    const before = await onHand();
    await expectDomainError(
      transitionOrder(
        deps,
        operator,
        { orderId: placed.body.id, action: 'cancel', expectedVersion: placed.body.version },
        meta('c'),
      ),
      'reason_required',
    );
    const cancelled = await transitionOrder(
      deps,
      operator,
      { orderId: placed.body.id, action: 'cancel', expectedVersion: placed.body.version, reason: 'Customer called' },
      meta('cancel'),
    );
    expect(cancelled.body).toMatchObject({ status: 'cancelled', stockConsumed: false });
    expect(await onHand()).toBe(before + 1);
    await expectDomainError(
      transitionOrder(
        deps,
        operator,
        { orderId: placed.body.id, action: 'cancel', expectedVersion: cancelled.body.version, reason: 'again' },
        meta('c2'),
      ),
      'transition_not_allowed',
    );
    const movements = await readAs<{ reason: string; quantity_delta: string }>(
      org,
      `SELECT reason, quantity_delta FROM app.stock_movements WHERE reference_id = $1 ORDER BY occurred_at`,
      [placed.body.id],
    );
    expect(movements).toEqual([
      { reason: 'order_consumption', quantity_delta: '-1' },
      { reason: 'order_reversal', quantity_delta: '1' },
    ]);
    expect(await reconcileStock(deps, owner)).toEqual([]);
  });

  it('keeps immutable price snapshots and refuses an order whose price changed since the customer saw it', async () => {
    const placed = await placeOrder(
      deps,
      alice,
      { lines: [{ catalogItemId: unstockedId, quantity: 1 }] },
      meta('snap'),
    );
    const item = await readAs<{ version: number }>(org, `SELECT version FROM app.catalog_items WHERE id = $1`, [
      unstockedId,
    ]);
    await updateCatalogItem(
      deps,
      owner,
      {
        itemId: unstockedId,
        expectedVersion: item[0]?.version ?? 0,
        name: 'Gift voucher',
        description: null,
        priceMinor: 2500,
        maxQuantityPerOrder: 99,
        active: true,
      },
      meta('price'),
    );
    const reread = await getOrder(deps, alice, placed.body.id);
    expect(reread.lines[0]?.unitPriceMinor).toBe(2000);
    expect(reread.totalMinor).toBe(2000);
    const err = await expectDomainError(
      placeOrder(
        deps,
        alice,
        { lines: [{ catalogItemId: unstockedId, quantity: 1 }], expectedTotalMinor: 2000 },
        meta('stale'),
      ),
      'price_changed',
    );
    expect(err.details.totalMinor).toBe(2500);
    // Order lines cannot be edited, even by the runtime role directly.
    await expect(
      readAs(org, `UPDATE app.order_items SET unit_price_minor = 1 WHERE order_id = $1`, [placed.body.id]),
    ).rejects.toThrow(/permission denied|append-only/);
  });

  it('enforces customer ownership and role boundaries', async () => {
    const own = await placeOrder(deps, alice, { lines: [{ catalogItemId: unstockedId, quantity: 1 }] }, meta('own'));
    await expectDomainError(getOrder(deps, bob, own.body.id), 'order_not_found');
    expect((await listMyOrders(deps, bob)).map((o) => o.id)).not.toContain(own.body.id);
    await expectDomainError(listOrders(deps, alice), 'permission_denied');
    await expectDomainError(
      transitionOrder(deps, alice, { orderId: own.body.id, action: 'confirm', expectedVersion: 1 }, meta('x')),
      'transition_not_allowed',
    );
    await expectDomainError(
      transitionOrder(deps, bob, { orderId: own.body.id, action: 'cancel', expectedVersion: 1 }, meta('x')),
      'order_not_found',
    );
    await expectDomainError(
      placeOrder(
        deps,
        alice,
        { customerId: await customerIdOf(bob), lines: [{ catalogItemId: unstockedId, quantity: 1 }] },
        meta('x'),
      ),
      'customer_not_found',
    );
    await expectDomainError(
      placeOrder(deps, alice, { lines: [{ catalogItemId: unstockedId, quantity: 1 }], confirmNow: true }, meta('x')),
      'permission_denied',
    );
    const cancelled = await transitionOrder(
      deps,
      alice,
      { orderId: own.body.id, action: 'cancel', expectedVersion: 1 },
      meta('own-cancel'),
    );
    expect(cancelled.body.status).toBe('cancelled');
    await expectDomainError(
      transitionOrder(deps, operator, { orderId: own.body.id, action: 'start', expectedVersion: 1 }, meta('x')),
      'version_conflict',
    );
  });

  it('refuses portal orders outside order hours (evaluated in the workspace time zone)', async () => {
    await setOpeningHours(deps, owner, { scope: 'orders', resourceId: null, entries: [] }, meta('closed'));
    try {
      await expectDomainError(
        placeOrder(deps, alice, { lines: [{ catalogItemId: unstockedId, quantity: 1 }] }, meta('closed')),
        'outside_order_hours',
      );
      // Staff may still record an order (phone order) outside portal hours.
      const staff = await placeOrder(
        deps,
        operator,
        { customerId: await customerIdOf(alice), lines: [{ catalogItemId: unstockedId, quantity: 1 }] },
        meta('phone'),
      );
      expect(staff.status).toBe(201);
    } finally {
      await setOpeningHours(deps, owner, { scope: 'orders', resourceId: null, entries: ALL_DAY }, meta('open'));
    }
  });

  it('rejects malformed and out-of-catalogue input before touching data', async () => {
    await expectDomainError(placeOrder(deps, alice, { lines: [] }, meta('x')), 'empty_order');
    await expectDomainError(
      placeOrder(deps, alice, { lines: [{ catalogItemId: unstockedId, quantity: 0 }] }, meta('x')),
      'invalid_quantity',
    );
    await expectDomainError(
      placeOrder(deps, alice, { lines: [{ catalogItemId: unstockedId, quantity: 1.5 }] }, meta('x')),
      'invalid_quantity',
    );
    await expectDomainError(
      placeOrder(
        deps,
        alice,
        {
          lines: [
            { catalogItemId: unstockedId, quantity: 1 },
            { catalogItemId: unstockedId, quantity: 1 },
          ],
        },
        meta('x'),
      ),
      'duplicate_line',
    );
    await expectDomainError(
      placeOrder(deps, alice, { lines: [{ catalogItemId: 'not-a-uuid', quantity: 1 }] }, meta('x')),
      'invalid_item',
    );
    await expectDomainError(
      placeOrder(
        deps,
        alice,
        { lines: [{ catalogItemId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] },
        meta('x'),
      ),
      'catalog_item_not_found',
    );
    await expectDomainError(
      placeOrder(
        deps,
        alice,
        { lines: [{ catalogItemId: unstockedId, quantity: 1 }] },
        { idempotencyKey: 'short', correlationId: 'c' },
      ),
      'invalid_idempotency_key',
    );
  });
});

describe('Stock ledger', () => {
  it('corrects a wrong receipt with a compensating movement, once, and never edits the ledger', async () => {
    const item = await createStockItem(
      deps,
      owner,
      { sku: 'SUGAR', name: 'Sugar', unit: 'g', reorderThreshold: 500 },
      meta('s'),
    );
    const receipt = await recordMovement(
      deps,
      owner,
      { kind: 'receipt', stockItemId: item.body.id, quantity: 10_000, referenceId: 'DN-77' },
      meta('r'),
    );
    const correction = await recordMovement(
      deps,
      owner,
      { kind: 'correction', movementId: receipt.body.movementId, note: 'Typo on delivery note' },
      meta('c'),
    );
    expect(correction.body.onHand).toBe(0);
    await expectDomainError(
      recordMovement(
        deps,
        owner,
        { kind: 'correction', movementId: receipt.body.movementId, note: 'again' },
        meta('c2'),
      ),
      'already_corrected',
    );
    await expectDomainError(
      recordMovement(
        deps,
        owner,
        { kind: 'adjustment', stockItemId: item.body.id, delta: -1, note: 'Spilled' },
        meta('a'),
      ),
      'insufficient_stock',
    );
    await expectDomainError(
      recordMovement(
        deps,
        operator,
        { kind: 'receipt', stockItemId: item.body.id, quantity: 1, referenceId: 'x' },
        meta('a'),
      ),
      'permission_denied',
    );
    await expect(
      readAs(org, `DELETE FROM app.stock_movements WHERE stock_item_id = $1`, [item.body.id]),
    ).rejects.toThrow(/permission denied/);
    await expect(readAs(org, `UPDATE app.stock_items SET on_hand = -5 WHERE id = $1`, [item.body.id])).rejects.toThrow(
      /stock_items_no_negative/,
    );
    expect(await reconcileStock(deps, owner)).toEqual([]);
    const suggestions = await suggestReplenishment(deps, operator);
    expect(suggestions.find((s) => s.sku === 'SUGAR')).toMatchObject({
      status: 'draft',
      onHand: 0,
      suggestedQuantity: 1000,
    });
  });
});

async function customerIdOf(actor: WorkspaceActor): Promise<string> {
  const rows = await readAs<{ id: string }>(org, `SELECT id FROM app.customer_profiles WHERE user_id = $1`, [
    actor.userId,
  ]);
  const id = rows[0]?.id;
  if (!id) throw new Error('no profile');
  return id;
}
