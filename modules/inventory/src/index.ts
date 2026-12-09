import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  fromBigint,
  notFound,
  recordEffect,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';

/**
 * Stock Management (#25). The append-only movement ledger is the source of truth; on_hand is a
 * projection written in the same transaction as each movement. Corrections are compensating
 * movements. Orders consume stock through `consumeForOrder` / `reverseForOrder`, which are
 * idempotent per (order, stock item) by a unique index.
 */
export const MODULE_ID = 'mod.stock-management';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Stock Management',
  kind: 'horizontal',
  dependsOn: [],
  permissions: ['inventory.read', 'inventory.manage'],
  ownsTables: ['app.stock_items', 'app.stock_movements'],
  emits: ['stock_item.created.v1', 'stock.moved.v1', 'stock.below_threshold.v1'],
  blockedOn: ['F2 module registry/entitlements (EntitlementGate adapter)', 'F1 apps/api routes'],
};

export type Unit = 'pcs' | 'g' | 'ml';
export type MovementReason = 'receipt' | 'order_consumption' | 'order_reversal' | 'adjustment' | 'correction';

export interface StockItem {
  id: string;
  sku: string;
  name: string;
  unit: Unit;
  onHand: number;
  reorderThreshold: number;
  reorderQuantity: number;
  allowNegative: boolean;
  version: number;
}

interface StockRow {
  id: string;
  sku: string;
  name: string;
  unit: Unit;
  on_hand: string;
  reorder_threshold: string;
  reorder_quantity: string;
  allow_negative: boolean;
  version: number;
}

const COLUMNS = 'id, sku, name, unit, on_hand, reorder_threshold, reorder_quantity, allow_negative, version';

function toItem(r: StockRow): StockItem {
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    unit: r.unit,
    onHand: fromBigint(r.on_hand),
    reorderThreshold: fromBigint(r.reorder_threshold),
    reorderQuantity: fromBigint(r.reorder_quantity),
    allowNegative: r.allow_negative,
    version: r.version,
  };
}

const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_QTY = 1_000_000_000_000;

function assertQuantity(q: number, field: string, allowNegative = false): void {
  if (!Number.isSafeInteger(q) || q === 0 || Math.abs(q) > MAX_QTY || (!allowNegative && q < 0)) {
    throw validation(
      'invalid_quantity',
      `${field} must be a ${allowNegative ? 'non-zero' : 'positive'} integer in base units`,
    );
  }
}

interface MovementInput {
  stockItemId: string;
  delta: number;
  reason: MovementReason;
  referenceType: 'order' | 'receipt' | 'stock_count' | 'manual';
  referenceId: string;
  correctsMovementId?: string;
  note?: string | null;
}

export class InsufficientStockError extends Error {
  readonly stockItemId: string;
  constructor(stockItemId: string) {
    super('insufficient stock');
    this.name = 'InsufficientStockError';
    this.stockItemId = stockItemId;
  }
}

/**
 * Append one movement and update the projection atomically. Returns null when an order movement
 * for this (order, item, reason) already exists, i.e. the call is a duplicate and changed nothing.
 * The conditional UPDATE takes the row lock, so concurrent decrements serialize and the last unit
 * can be taken only once; the CHECK constraint is the backstop.
 */
/** Upper bound of a stock level (well inside 2^53, so every value stays an exact JS number). */
export const MAX_ON_HAND = 1_000_000_000_000_000;

async function applyMovement(
  tx: Tx,
  actor: WorkspaceActor,
  m: MovementInput,
): Promise<{ movementId: string; onHand: number } | null> {
  const movementId = randomUUID();
  const inserted = await tx.query(
    `INSERT INTO app.stock_movements (tenant_id, workspace_id, id, stock_item_id, quantity_delta, reason,
       reference_type, reference_id, corrects_movement_id, note, actor_type, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (workspace_id, stock_item_id, reason, reference_id)
       WHERE reason IN ('order_consumption', 'order_reversal') DO NOTHING`,
    [
      actor.tenantId,
      actor.workspaceId,
      movementId,
      m.stockItemId,
      m.delta,
      m.reason,
      m.referenceType,
      m.referenceId,
      m.correctsMovementId ?? null,
      m.note ?? null,
      actor.role === 'service_agent' ? 'service' : 'user',
      actor.userId,
    ],
  );
  if (inserted.rowCount === 0) return null;
  const { rows } = await tx.query<{ on_hand: string }>(
    `UPDATE app.stock_items SET on_hand = on_hand + $3, updated_at = now(), version = version + 1
      WHERE workspace_id = $1 AND id = $2 AND (allow_negative OR on_hand + $3 >= 0)
        AND abs(on_hand + $3) <= ${String(MAX_ON_HAND)}
      RETURNING on_hand`,
    [actor.workspaceId, m.stockItemId, m.delta],
  );
  const row = rows[0];
  if (!row) {
    const exists = await tx.query<{ on_hand: string }>(
      `SELECT on_hand FROM app.stock_items WHERE workspace_id = $1 AND id = $2`,
      [actor.workspaceId, m.stockItemId],
    );
    const current = exists.rows[0];
    if (!current) throw notFound('stock_item');
    if (BigInt(current.on_hand) + BigInt(m.delta) > BigInt(MAX_ON_HAND)) {
      throw conflict('stock_out_of_range', 'the resulting stock level is out of range');
    }
    throw new InsufficientStockError(m.stockItemId);
  }
  return { movementId, onHand: fromBigint(row.on_hand) };
}

async function emitMovement(
  tx: Tx,
  actor: WorkspaceActor,
  correlationId: string,
  m: MovementInput,
  result: { movementId: string; onHand: number },
  threshold: number,
): Promise<void> {
  await recordEffect(tx, actor, correlationId, {
    action: `stock.${m.reason}`,
    targetType: 'stock_item',
    targetId: m.stockItemId,
    eventType: 'stock.moved.v1',
    payload: {
      stockItemId: m.stockItemId,
      movementId: result.movementId,
      delta: m.delta,
      reason: m.reason,
      referenceType: m.referenceType,
      referenceId: m.referenceId,
      onHand: result.onHand,
    },
    metadata: { reason: m.reason, delta: m.delta },
  });
  if (m.delta < 0 && result.onHand <= threshold && result.onHand - m.delta > threshold) {
    await recordEffect(tx, actor, correlationId, {
      action: 'stock.below_threshold',
      targetType: 'stock_item',
      targetId: m.stockItemId,
      eventType: 'stock.below_threshold.v1',
      payload: { stockItemId: m.stockItemId, onHand: result.onHand, threshold },
    });
  }
}

// ---- Interface for the Orders module (same transaction) ----------------------------------------

export interface OrderConsumption {
  stockItemId: string;
  units: number;
}

/**
 * Consume stock for an order (one movement per stock item). Idempotent: a second call for the same
 * order changes nothing. Throws InsufficientStockError when an item would go negative.
 */
export async function consumeForOrder(
  tx: Tx,
  actor: WorkspaceActor,
  correlationId: string,
  orderId: string,
  lines: readonly OrderConsumption[],
): Promise<void> {
  // Lock in a stable order (by id) so two orders sharing items cannot deadlock.
  const sorted = [...aggregate(lines)].sort((a, b) => (a.stockItemId < b.stockItemId ? -1 : 1));
  for (const line of sorted) {
    const m: MovementInput = {
      stockItemId: line.stockItemId,
      delta: -line.units,
      reason: 'order_consumption',
      referenceType: 'order',
      referenceId: orderId,
    };
    const result = await applyMovement(tx, actor, m);
    if (result) await emitMovement(tx, actor, correlationId, m, result, await thresholdOf(tx, actor, line.stockItemId));
  }
}

/** Compensating movements for a cancelled order that had consumed stock. Idempotent. */
export async function reverseForOrder(
  tx: Tx,
  actor: WorkspaceActor,
  correlationId: string,
  orderId: string,
  lines: readonly OrderConsumption[],
): Promise<void> {
  const sorted = [...aggregate(lines)].sort((a, b) => (a.stockItemId < b.stockItemId ? -1 : 1));
  for (const line of sorted) {
    const m: MovementInput = {
      stockItemId: line.stockItemId,
      delta: line.units,
      reason: 'order_reversal',
      referenceType: 'order',
      referenceId: orderId,
    };
    const result = await applyMovement(tx, actor, m);
    if (result) await emitMovement(tx, actor, correlationId, m, result, 0);
  }
}

function aggregate(lines: readonly OrderConsumption[]): OrderConsumption[] {
  const totals = new Map<string, number>();
  for (const l of lines) {
    const next = (totals.get(l.stockItemId) ?? 0) + l.units;
    if (!Number.isSafeInteger(next)) throw validation('invalid_quantity', 'quantity out of range');
    totals.set(l.stockItemId, next);
  }
  return [...totals].map(([stockItemId, units]) => ({ stockItemId, units }));
}

async function thresholdOf(tx: Tx, actor: WorkspaceActor, stockItemId: string): Promise<number> {
  const { rows } = await tx.query<{ reorder_threshold: string }>(
    `SELECT reorder_threshold FROM app.stock_items WHERE workspace_id = $1 AND id = $2`,
    [actor.workspaceId, stockItemId],
  );
  return rows[0] ? fromBigint(rows[0].reorder_threshold) : 0;
}

/** Current on-hand quantities for the given items (availability check before confirmation). */
export async function onHandFor(
  tx: Tx,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, { onHand: number; allowNegative: boolean }>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.query<{ id: string; on_hand: string; allow_negative: boolean }>(
    `SELECT id, on_hand, allow_negative FROM app.stock_items WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [workspaceId, ids],
  );
  return new Map(rows.map((r) => [r.id, { onHand: fromBigint(r.on_hand), allowNegative: r.allow_negative }]));
}

// ---- Commands ----------------------------------------------------------------------------------

export async function createStockItem(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: {
    sku: string;
    name: string;
    unit: Unit;
    reorderThreshold?: number;
    reorderQuantity?: number;
    allowNegative?: boolean;
  },
  meta: CommandMeta,
) {
  requirePermission(actor, 'inventory.manage');
  if (!SKU.test(input.sku)) throw validation('invalid_sku', 'sku must be 1-64 characters [A-Za-z0-9._-]');
  if (input.name.trim().length < 1 || input.name.length > 200)
    throw validation('invalid_name', 'name must be 1-200 characters');
  if (!['pcs', 'g', 'ml'].includes(input.unit)) throw validation('invalid_unit', 'unit must be pcs, g or ml');
  for (const [k, v] of [
    ['reorderThreshold', input.reorderThreshold ?? 0],
    ['reorderQuantity', input.reorderQuantity ?? 0],
  ] as const) {
    if (!Number.isSafeInteger(v) || v < 0) throw validation('invalid_quantity', `${k} must be a non-negative integer`);
  }
  // Allowing negative stock is an explicit owner/manager decision.
  if (input.allowNegative === true) requirePermission(actor, 'operations.configure');
  return runCommand(deps, actor, 'inventory.create_item', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const id = randomUUID();
    let row: StockRow;
    try {
      const result = await tx.query<StockRow>(
        `INSERT INTO app.stock_items (tenant_id, workspace_id, id, sku, name, unit, reorder_threshold, reorder_quantity, allow_negative)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
        [
          actor.tenantId,
          actor.workspaceId,
          id,
          input.sku,
          input.name.trim(),
          input.unit,
          input.reorderThreshold ?? 0,
          input.reorderQuantity ?? 0,
          input.allowNegative ?? false,
        ],
      );
      row = result.rows[0] as StockRow;
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw conflict('duplicate_sku', 'a stock item with this sku already exists');
      throw error;
    }
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'stock_item.created',
      targetType: 'stock_item',
      targetId: id,
      eventType: 'stock_item.created.v1',
      aggregateVersion: 1,
      payload: { stockItemId: id, sku: input.sku, unit: input.unit },
    });
    return { status: 201, body: toItem(row) };
  });
}

/**
 * Record a goods receipt (+), a manual adjustment (+/-, with a reason note) or a correction of an
 * earlier movement (exact negation of it). No movement is ever deleted or edited.
 */
export async function recordMovement(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input:
    | { kind: 'receipt'; stockItemId: string; quantity: number; referenceId: string; note?: string | null }
    | { kind: 'adjustment'; stockItemId: string; delta: number; note: string }
    | { kind: 'correction'; movementId: string; note: string },
  meta: CommandMeta,
) {
  requirePermission(actor, 'inventory.manage');
  if (input.kind === 'receipt') assertQuantity(input.quantity, 'quantity');
  if (input.kind === 'adjustment') assertQuantity(input.delta, 'delta', true);
  if (input.kind !== 'receipt' && (input.note.trim().length < 3 || input.note.length > 500)) {
    throw validation('note_required', 'adjustments and corrections need a reason (3-500 characters)');
  }
  return runCommand(deps, actor, `inventory.${input.kind}`, meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    let m: MovementInput;
    if (input.kind === 'receipt') {
      m = {
        stockItemId: input.stockItemId,
        delta: input.quantity,
        reason: 'receipt',
        referenceType: 'receipt',
        referenceId: input.referenceId,
        note: input.note ?? null,
      };
    } else if (input.kind === 'adjustment') {
      m = {
        stockItemId: input.stockItemId,
        delta: input.delta,
        reason: 'adjustment',
        referenceType: 'manual',
        referenceId: meta.idempotencyKey,
        note: input.note,
      };
    } else {
      const { rows } = await tx.query<{ stock_item_id: string; quantity_delta: string; reason: MovementReason }>(
        `SELECT stock_item_id, quantity_delta, reason FROM app.stock_movements WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, input.movementId],
      );
      const original = rows[0];
      if (!original) throw notFound('movement');
      if (
        original.reason === 'order_consumption' ||
        original.reason === 'order_reversal' ||
        original.reason === 'correction'
      ) {
        throw conflict(
          'not_correctable',
          'order movements are reversed by cancelling the order; corrections are final',
        );
      }
      m = {
        stockItemId: original.stock_item_id,
        delta: -fromBigint(original.quantity_delta),
        reason: 'correction',
        referenceType: 'manual',
        referenceId: input.movementId,
        correctsMovementId: input.movementId,
        note: input.note,
      };
    }
    let result: { movementId: string; onHand: number } | null;
    try {
      result = await applyMovement(tx, actor, m);
    } catch (error) {
      if (error instanceof InsufficientStockError) {
        throw conflict('insufficient_stock', 'this movement would make stock negative', { stockItemId: m.stockItemId });
      }
      if ((error as { code?: string }).code === '23505')
        throw conflict('already_corrected', 'this movement was already corrected');
      if ((error as { code?: string }).code === '23503') throw notFound('stock_item');
      throw error;
    }
    if (!result) throw conflict('duplicate_movement', 'duplicate movement');
    await emitMovement(tx, actor, meta.correlationId, m, result, await thresholdOf(tx, actor, m.stockItemId));
    return { status: 201, body: { movementId: result.movementId, stockItemId: m.stockItemId, onHand: result.onHand } };
  });
}

// ---- Queries -----------------------------------------------------------------------------------

export async function listStock(deps: ModuleDeps, actor: WorkspaceActor): Promise<StockItem[]> {
  requirePermission(actor, 'inventory.read');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<StockRow>(
      `SELECT ${COLUMNS} FROM app.stock_items WHERE workspace_id = $1 ORDER BY sku LIMIT 1000`,
      [actor.workspaceId],
    );
    return rows.map(toItem);
  });
}

export interface Movement {
  id: string;
  stockItemId: string;
  delta: number;
  reason: MovementReason;
  referenceType: string;
  referenceId: string;
  correctsMovementId: string | null;
  occurredAt: string;
}

export async function listMovements(deps: ModuleDeps, actor: WorkspaceActor, stockItemId: string): Promise<Movement[]> {
  requirePermission(actor, 'inventory.read');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{
      id: string;
      stock_item_id: string;
      quantity_delta: string;
      reason: MovementReason;
      reference_type: string;
      reference_id: string;
      corrects_movement_id: string | null;
      occurred_at: Date;
    }>(
      `SELECT id, stock_item_id, quantity_delta, reason, reference_type, reference_id, corrects_movement_id, occurred_at
         FROM app.stock_movements WHERE workspace_id = $1 AND stock_item_id = $2
        ORDER BY occurred_at DESC, id DESC LIMIT 500`,
      [actor.workspaceId, stockItemId],
    );
    return rows.map((r) => ({
      id: r.id,
      stockItemId: r.stock_item_id,
      delta: fromBigint(r.quantity_delta),
      reason: r.reason,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      correctsMovementId: r.corrects_movement_id,
      occurredAt: r.occurred_at.toISOString(),
    }));
  });
}

export interface ReconciliationIssue {
  stockItemId: string;
  sku: string;
  onHand: number;
  ledgerSum: number;
}

/** Items whose projection differs from the ledger. Expected to be empty; anything else is an incident. */
export async function reconcileStock(deps: ModuleDeps, actor: WorkspaceActor): Promise<ReconciliationIssue[]> {
  requirePermission(actor, 'inventory.read');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{ id: string; sku: string; on_hand: string; ledger: string }>(
      `SELECT i.id, i.sku, i.on_hand, COALESCE(sum(m.quantity_delta), 0) AS ledger
         FROM app.stock_items i
         LEFT JOIN app.stock_movements m ON m.workspace_id = i.workspace_id AND m.stock_item_id = i.id
        WHERE i.workspace_id = $1
        GROUP BY i.id, i.sku, i.on_hand
       HAVING i.on_hand <> COALESCE(sum(m.quantity_delta), 0)`,
      [actor.workspaceId],
    );
    return rows.map((r) => ({
      stockItemId: r.id,
      sku: r.sku,
      onHand: fromBigint(r.on_hand),
      ledgerSum: fromBigint(r.ledger),
    }));
  });
}

export interface ReplenishmentSuggestion {
  stockItemId: string;
  sku: string;
  name: string;
  unit: Unit;
  onHand: number;
  reorderThreshold: number;
  suggestedQuantity: number;
  /** Always 'draft': nothing is ordered from a supplier and no money moves without a human. */
  status: 'draft';
}

/** Draft procurement suggestions for items at or below their threshold. Computed, never sent. */
export async function suggestReplenishment(
  deps: ModuleDeps,
  actor: WorkspaceActor,
): Promise<ReplenishmentSuggestion[]> {
  const items = await listStock(deps, actor);
  return items
    .filter((i) => i.reorderThreshold > 0 && i.onHand <= i.reorderThreshold)
    .map((i) => ({
      stockItemId: i.id,
      sku: i.sku,
      name: i.name,
      unit: i.unit,
      onHand: i.onHand,
      reorderThreshold: i.reorderThreshold,
      suggestedQuantity: i.reorderQuantity > 0 ? i.reorderQuantity : Math.max(i.reorderThreshold * 2 - i.onHand, 1),
      status: 'draft' as const,
    }));
}

/** Stock items at or below their reorder threshold, for the operational overview (counts only). */
export async function countLowStock(tx: Tx, workspaceId: string): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM app.stock_items
      WHERE workspace_id = $1 AND reorder_threshold > 0 AND on_hand <= reorder_threshold`,
    [workspaceId],
  );
  return Number(rows[0]?.n ?? 0);
}
