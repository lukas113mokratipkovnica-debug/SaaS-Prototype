import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import { lockItemsForSale } from '@saas/mod-catalog';
import { findProfileForUser, getProfileById, resolveCustomerFor } from '@saas/mod-customer-profiles';
import { consumeForOrder, InsufficientStockError, onHandFor, reverseForOrder } from '@saas/mod-inventory';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  forbidden,
  fromBigint,
  hasModulePermission,
  isWithinOrderHours,
  loadSettings,
  multiplyMinor,
  notFound,
  notify,
  recordEffect,
  requireAnyPermission,
  requireEntitlement,
  runCommand,
  runQuery,
  sumMinor,
  validation,
} from '@saas/module-kernel';
import type { OrderAction, OrderStatus } from './state.js';
import { decideTransition, isOrderAction } from './state.js';

export * from './state.js';

/** Orders (#19): Workflow A, order to fulfilment. Single source of truth for orders. */
export const MODULE_ID = 'mod.orders';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Orders',
  kind: 'horizontal',
  dependsOn: ['mod.digital-catalogue', 'mod.customer-profiles', 'mod.stock-management'],
  permissions: ['orders.read', 'orders.manage', 'orders.place_own', 'orders.read_own'],
  ownsTables: ['app.orders', 'app.order_items', 'app.order_status_changes', 'app.order_counters'],
  emits: ['order.submitted.v1', 'order.status_changed.v1'],
  blockedOn: [
    'F2 module registry/entitlements (EntitlementGate adapter)',
    'F1 apps/api routes and session-based actor resolution',
    'Payments (#24, phase C): orders are not paid online; no money moves',
  ],
};

export interface OrderLineView {
  lineNo: number;
  catalogItemId: string;
  sku: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}

export interface OrderView {
  id: string;
  number: number;
  customerId: string;
  channel: 'portal' | 'staff';
  status: OrderStatus;
  currency: string;
  totalMinor: number;
  customerNote: string | null;
  statusReason: string | null;
  stockConsumed: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
  lines: OrderLineView[];
}

interface OrderRow {
  id: string;
  number: string;
  customer_id: string;
  channel: 'portal' | 'staff';
  status: OrderStatus;
  currency: string;
  total_minor: string;
  customer_note: string | null;
  status_reason: string | null;
  stock_consumed: boolean;
  created_at: Date;
  updated_at: Date;
  version: number;
}

interface LineRow {
  order_id: string;
  line_no: number;
  catalog_item_id: string;
  sku_snapshot: string;
  name_snapshot: string;
  unit_price_minor: string;
  quantity: number;
  line_total_minor: string;
  stock_item_id: string | null;
  stock_units: string | null;
}

const ORDER_COLUMNS = `id, number, customer_id, channel, status, currency, total_minor, customer_note, status_reason,
  stock_consumed, created_at, updated_at, version`;

function toView(o: OrderRow, lines: LineRow[]): OrderView {
  return {
    id: o.id,
    number: fromBigint(o.number),
    customerId: o.customer_id,
    channel: o.channel,
    status: o.status,
    currency: o.currency,
    totalMinor: fromBigint(o.total_minor),
    customerNote: o.customer_note,
    statusReason: o.status_reason,
    stockConsumed: o.stock_consumed,
    createdAt: o.created_at.toISOString(),
    updatedAt: o.updated_at.toISOString(),
    version: o.version,
    lines: lines
      .filter((l) => l.order_id === o.id)
      .sort((a, b) => a.line_no - b.line_no)
      .map((l) => ({
        lineNo: l.line_no,
        catalogItemId: l.catalog_item_id,
        sku: l.sku_snapshot,
        name: l.name_snapshot,
        unitPriceMinor: fromBigint(l.unit_price_minor),
        quantity: l.quantity,
        lineTotalMinor: fromBigint(l.line_total_minor),
      })),
  };
}

async function loadLines(tx: Tx, workspaceId: string, orderIds: readonly string[]): Promise<LineRow[]> {
  if (orderIds.length === 0) return [];
  const { rows } = await tx.query<LineRow>(
    `SELECT order_id, line_no, catalog_item_id, sku_snapshot, name_snapshot, unit_price_minor, quantity,
            line_total_minor, stock_item_id, stock_units
       FROM app.order_items WHERE workspace_id = $1 AND order_id = ANY($2::uuid[])`,
    [workspaceId, orderIds],
  );
  return rows;
}

function consumptionOf(lines: readonly LineRow[]) {
  return lines
    .filter((l) => l.stock_item_id !== null && l.stock_units !== null)
    .map((l) => ({
      stockItemId: l.stock_item_id as string,
      units: multiplyMinor(fromBigint(l.stock_units as string), l.quantity),
    }));
}

async function consumeOrFail(tx: Tx, actor: WorkspaceActor, correlationId: string, orderId: string, lines: LineRow[]) {
  try {
    await consumeForOrder(tx, actor, correlationId, orderId, consumptionOf(lines));
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      throw conflict('insufficient_stock', 'not enough stock to confirm this order', {
        stockItemId: error.stockItemId,
      });
    }
    throw error;
  }
}

async function recordStatusChange(
  tx: Tx,
  actor: WorkspaceActor,
  correlationId: string,
  order: { id: string; number: number; customerId: string; version: number },
  from: OrderStatus | null,
  to: OrderStatus,
): Promise<void> {
  await tx.query(
    `INSERT INTO app.order_status_changes (tenant_id, workspace_id, id, order_id, from_status, to_status, actor_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())`,
    [actor.tenantId, actor.workspaceId, randomUUID(), order.id, from, to, actor.userId],
  );
  await recordEffect(tx, actor, correlationId, {
    action: from === null ? 'order.submitted' : 'order.status_changed',
    targetType: 'order',
    targetId: order.id,
    eventType: from === null ? 'order.submitted.v1' : 'order.status_changed.v1',
    aggregateVersion: order.version,
    payload: { orderId: order.id, number: order.number, from, to },
    metadata: { from, to },
  });
  // Tell the customer (portal login only) about every change after submission, in-app.
  const customer = await getProfileById(tx, actor.workspaceId, order.customerId);
  if (customer?.userId && customer.userId !== actor.userId) {
    await notify(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      recipientUserId: customer.userId,
      kind: 'order.status_changed',
      sourceKey: `order:${order.id}:${to}`,
      payload: { orderId: order.id, number: order.number, status: to },
    });
  }
}

// ---- Place an order ------------------------------------------------------------------------------

export interface PlaceOrderInput {
  /** Required for staff orders; a customer always orders for their own profile. */
  customerId?: string;
  lines: { catalogItemId: string; quantity: number }[];
  note?: string | null;
  /** Total the customer saw. If prices changed meanwhile, the order is refused (no silent repricing). */
  expectedTotalMinor?: number;
  /** Staff only: confirm immediately (consumes stock). */
  confirmNow?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function validatePlaceOrder(input: PlaceOrderInput): void {
  if (!Array.isArray(input.lines) || input.lines.length === 0)
    throw validation('empty_order', 'an order needs at least one line');
  const seen = new Set<string>();
  for (const line of input.lines) {
    if (!UUID.test(line.catalogItemId)) throw validation('invalid_item', 'catalogItemId must be a UUID');
    if (seen.has(line.catalogItemId)) throw validation('duplicate_line', 'each item may appear once; use quantity');
    seen.add(line.catalogItemId);
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 10000) {
      throw validation('invalid_quantity', 'quantity must be an integer 1-10000');
    }
  }
  if (input.note != null && input.note.length > 1000)
    throw validation('invalid_note', 'note is at most 1000 characters');
  if (
    input.expectedTotalMinor !== undefined &&
    (!Number.isSafeInteger(input.expectedTotalMinor) || input.expectedTotalMinor < 0)
  ) {
    throw validation('invalid_amount', 'expectedTotalMinor must be a non-negative integer');
  }
}

export async function placeOrder(deps: ModuleDeps, actor: WorkspaceActor, input: PlaceOrderInput, meta: CommandMeta) {
  const scope = requireAnyPermission(actor, ['orders.manage', 'orders.place_own']);
  const viaStaff = scope === 'orders.manage';
  if (input.confirmNow === true && !viaStaff)
    throw forbidden('permission_denied', 'only staff can confirm on creation');
  validatePlaceOrder(input);
  return runCommand(deps, actor, 'orders.place', meta, input, async (tx) => {
    for (const id of [MODULE_ID, 'mod.digital-catalogue'])
      await requireEntitlement(deps.entitlements, tx, actor.workspaceId, id);
    const settings = await loadSettings(tx, actor.workspaceId);
    const { profile } = await resolveCustomerFor(tx, actor, input.customerId, {
      own: 'orders.place_own',
      staff: 'orders.manage',
    });
    if (input.lines.length > settings.maxOrderLines) {
      throw validation('too_many_lines', `at most ${settings.maxOrderLines} lines per order`);
    }
    const now = deps.now?.() ?? new Date();
    if (!viaStaff && !(await isWithinOrderHours(tx, actor.workspaceId, now))) {
      throw conflict('outside_order_hours', 'orders are not accepted at this time');
    }

    const items = await lockItemsForSale(
      tx,
      actor.workspaceId,
      input.lines.map((l) => l.catalogItemId),
    );
    const priced = input.lines.map((line, index) => {
      const item = items.get(line.catalogItemId);
      if (!item || !item.active || item.kind !== 'product') throw notFound('catalog_item');
      if (item.currency !== settings.currency)
        throw conflict('currency_mismatch', 'item currency differs from workspace currency');
      if (line.quantity > item.maxQuantityPerOrder) {
        throw validation('quantity_limit', `at most ${item.maxQuantityPerOrder} of ${item.sku} per order`, {
          sku: item.sku,
        });
      }
      return {
        lineNo: index + 1,
        item,
        quantity: line.quantity,
        lineTotal: multiplyMinor(item.priceMinor, line.quantity),
      };
    });
    const total = sumMinor(priced.map((p) => p.lineTotal));
    if (input.expectedTotalMinor !== undefined && input.expectedTotalMinor !== total) {
      throw conflict('price_changed', 'prices changed since the order was prepared', { totalMinor: total });
    }

    // Availability at submission (fast feedback). The authoritative check is the conditional
    // decrement at confirmation.
    const needs = new Map<string, number>();
    for (const p of priced) {
      if (p.item.stockItemId !== null && p.item.stockUnitsPerItem !== null) {
        needs.set(
          p.item.stockItemId,
          (needs.get(p.item.stockItemId) ?? 0) + multiplyMinor(p.item.stockUnitsPerItem, p.quantity),
        );
      }
    }
    const stock = await onHandFor(tx, actor.workspaceId, [...needs.keys()]);
    for (const [stockItemId, units] of needs) {
      const s = stock.get(stockItemId);
      if (!s || (!s.allowNegative && s.onHand < units)) {
        throw conflict('insufficient_stock', 'not enough stock for this order', { stockItemId });
      }
    }

    const { rows: counter } = await tx.query<{ last_number: string }>(
      `INSERT INTO app.order_counters (tenant_id, workspace_id, last_number) VALUES ($1, $2, 1)
       ON CONFLICT (workspace_id) DO UPDATE SET last_number = app.order_counters.last_number + 1
       RETURNING last_number`,
      [actor.tenantId, actor.workspaceId],
    );
    const number = fromBigint((counter[0] as { last_number: string }).last_number);
    const orderId = randomUUID();
    await tx.query(
      `INSERT INTO app.orders (tenant_id, workspace_id, id, number, customer_id, channel, status, currency, total_minor,
         customer_note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'submitted', $7, $8, $9, $10)`,
      [
        actor.tenantId,
        actor.workspaceId,
        orderId,
        number,
        profile.id,
        viaStaff ? 'staff' : 'portal',
        settings.currency,
        total,
        input.note ?? null,
        actor.userId,
      ],
    );
    for (const p of priced) {
      await tx.query(
        `INSERT INTO app.order_items (tenant_id, workspace_id, order_id, line_no, catalog_item_id, sku_snapshot,
           name_snapshot, unit_price_minor, quantity, line_total_minor, stock_item_id, stock_units)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          actor.tenantId,
          actor.workspaceId,
          orderId,
          p.lineNo,
          p.item.id,
          p.item.sku,
          p.item.name,
          p.item.priceMinor,
          p.quantity,
          p.lineTotal,
          p.item.stockItemId,
          p.item.stockUnitsPerItem,
        ],
      );
    }
    let version = 1;
    await recordStatusChange(
      tx,
      actor,
      meta.correlationId,
      { id: orderId, number, customerId: profile.id, version },
      null,
      'submitted',
    );

    const autoConfirm = viaStaff ? input.confirmNow === true : settings.ordersAutoAccept;
    if (autoConfirm) {
      const lines = await loadLines(tx, actor.workspaceId, [orderId]);
      await consumeOrFail(tx, actor, meta.correlationId, orderId, lines);
      await tx.query(
        `UPDATE app.orders SET status = 'confirmed', stock_consumed = $3, updated_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, orderId, consumptionOf(lines).length > 0],
      );
      version = 2;
      await recordStatusChange(
        tx,
        actor,
        meta.correlationId,
        { id: orderId, number, customerId: profile.id, version },
        'submitted',
        'confirmed',
      );
    }
    const view = await readOrder(tx, actor.workspaceId, orderId);
    return { status: 201, body: view as OrderView };
  });
}

async function readOrder(tx: Tx, workspaceId: string, orderId: string): Promise<OrderView | null> {
  const { rows } = await tx.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM app.orders WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, orderId],
  );
  const row = rows[0];
  if (!row) return null;
  return toView(row, await loadLines(tx, workspaceId, [orderId]));
}

// ---- Transitions -------------------------------------------------------------------------------

export interface TransitionInput {
  orderId: string;
  action: OrderAction;
  expectedVersion: number;
  reason?: string | null;
}

export async function transitionOrder(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: TransitionInput,
  meta: CommandMeta,
) {
  const scope = requireAnyPermission(actor, ['orders.manage', 'orders.place_own']);
  if (!isOrderAction(input.action)) throw validation('invalid_action', 'unknown order action');
  if (!Number.isInteger(input.expectedVersion)) throw validation('version_required', 'expectedVersion is required');
  if (input.reason != null && input.reason.length > 500)
    throw validation('invalid_reason', 'reason is at most 500 characters');
  if ((input.action === 'reject' || input.action === 'cancel') && scope === 'orders.manage' && !input.reason?.trim()) {
    throw validation('reason_required', 'staff must give a reason to reject or cancel');
  }
  return runCommand(deps, actor, `orders.${input.action}`, meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { rows } = await tx.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM app.orders WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [actor.workspaceId, input.orderId],
    );
    const order = rows[0];
    if (!order) throw notFound('order');
    let party: 'staff' | 'customer' = 'staff';
    if (scope !== 'orders.manage') {
      const { profile } = await resolveCustomerFor(tx, actor, undefined, {
        own: 'orders.place_own',
        staff: 'orders.manage',
      });
      if (profile.id !== order.customer_id) throw notFound('order');
      party = 'customer';
    }
    if (order.version !== input.expectedVersion) {
      throw conflict('version_conflict', 'the order changed meanwhile; reload and retry', { version: order.version });
    }
    const decision = decideTransition(order.status, input.action, party, order.stock_consumed);
    if (!decision.allowed) throw conflict('transition_not_allowed', decision.reason, { status: order.status });

    const lines = await loadLines(tx, actor.workspaceId, [order.id]);
    let stockConsumed = order.stock_consumed;
    if (decision.consumesStock) {
      await consumeOrFail(tx, actor, meta.correlationId, order.id, lines);
      stockConsumed = consumptionOf(lines).length > 0;
    }
    if (decision.reversesStock) {
      await reverseForOrder(tx, actor, meta.correlationId, order.id, consumptionOf(lines));
      stockConsumed = false;
    }
    const updated = await tx.query<OrderRow>(
      `UPDATE app.orders SET status = $3, status_reason = $4, stock_consumed = $5, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND version = $6 RETURNING ${ORDER_COLUMNS}`,
      [actor.workspaceId, order.id, decision.to, input.reason ?? null, stockConsumed, order.version],
    );
    const next = updated.rows[0] as OrderRow;
    await recordStatusChange(
      tx,
      actor,
      meta.correlationId,
      { id: next.id, number: fromBigint(next.number), customerId: next.customer_id, version: next.version },
      order.status,
      decision.to,
    );
    return { status: 200, body: toView(next, lines) };
  });
}

// ---- Queries -------------------------------------------------------------------------------------

/** Operational queue for staff: newest first, optionally filtered by status. */
export async function listOrders(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  options: { statuses?: OrderStatus[]; limit?: number } = {},
): Promise<OrderView[]> {
  requireAnyPermission(actor, ['orders.read']);
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM app.orders
        WHERE workspace_id = $1 AND ($2::text[] IS NULL OR status = ANY($2::text[]))
        ORDER BY created_at DESC, id DESC LIMIT $3`,
      [actor.workspaceId, options.statuses ?? null, Math.min(Math.max(options.limit ?? 50, 1), 200)],
    );
    const lines = await loadLines(
      tx,
      actor.workspaceId,
      rows.map((r) => r.id),
    );
    return rows.map((r) => toView(r, lines));
  });
}

/** The signed-in customer's own orders. */
export async function listMyOrders(deps: ModuleDeps, actor: WorkspaceActor): Promise<OrderView[]> {
  requireAnyPermission(actor, ['orders.read_own']);
  return runQuery(deps, actor, async (tx) => {
    const profile = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (!profile) return [];
    const { rows } = await tx.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM app.orders WHERE workspace_id = $1 AND customer_id = $2
        ORDER BY created_at DESC, id DESC LIMIT 100`,
      [actor.workspaceId, profile.id],
    );
    const lines = await loadLines(
      tx,
      actor.workspaceId,
      rows.map((r) => r.id),
    );
    return rows.map((r) => toView(r, lines));
  });
}

/** One order: staff with orders.read, or its own customer. Others get not_found (no disclosure). */
export async function getOrder(deps: ModuleDeps, actor: WorkspaceActor, orderId: string): Promise<OrderView> {
  const scope = requireAnyPermission(actor, ['orders.read', 'orders.read_own']);
  return runQuery(deps, actor, async (tx) => {
    if (!UUID.test(orderId)) throw notFound('order');
    const view = await readOrder(tx, actor.workspaceId, orderId);
    if (!view) throw notFound('order');
    if (scope === 'orders.read_own' && !hasModulePermission(actor, 'orders.read')) {
      const profile = await getProfileById(tx, actor.workspaceId, view.customerId);
      if (profile?.userId !== actor.userId) throw notFound('order');
    }
    return view;
  });
}

export interface StatusChange {
  from: OrderStatus | null;
  to: OrderStatus;
  occurredAt: string;
}

export async function getOrderTimeline(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  orderId: string,
): Promise<StatusChange[]> {
  await getOrder(deps, actor, orderId); // same visibility rules
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{ from_status: OrderStatus | null; to_status: OrderStatus; occurred_at: Date }>(
      `SELECT from_status, to_status, occurred_at FROM app.order_status_changes
        WHERE workspace_id = $1 AND order_id = $2 ORDER BY occurred_at, id`,
      [actor.workspaceId, orderId],
    );
    return rows.map((r) => ({ from: r.from_status, to: r.to_status, occurredAt: r.occurred_at.toISOString() }));
  });
}

/** Open orders per status, for the operational overview (counts only). */
export async function openOrderCounts(
  tx: Tx,
  workspaceId: string,
): Promise<{ submitted: number; confirmed: number; inProgress: number }> {
  const { rows } = await tx.query<{ submitted: string; confirmed: string; in_progress: string }>(
    `SELECT count(*) FILTER (WHERE status = 'submitted') AS submitted,
            count(*) FILTER (WHERE status = 'confirmed') AS confirmed,
            count(*) FILTER (WHERE status = 'in_progress') AS in_progress
       FROM app.orders WHERE workspace_id = $1 AND status IN ('submitted', 'confirmed', 'in_progress')`,
    [workspaceId],
  );
  const r = rows[0];
  return {
    submitted: Number(r?.submitted ?? 0),
    confirmed: Number(r?.confirmed ?? 0),
    inProgress: Number(r?.in_progress ?? 0),
  };
}
