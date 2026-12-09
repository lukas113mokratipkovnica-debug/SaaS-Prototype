import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  assertCurrency,
  assertMinor,
  conflict,
  fromBigint,
  hasModulePermission,
  loadSettings,
  notFound,
  oneOf,
  recordEffect,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';

/** Digital Catalogue (#20): sellable products and bookable services with current prices. */
export const MODULE_ID = 'mod.digital-catalogue';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Digital Catalogue',
  kind: 'horizontal',
  dependsOn: ['mod.stock-management'],
  permissions: ['catalog.read', 'catalog.manage'],
  ownsTables: ['app.catalog_items'],
  emits: ['catalog_item.created.v1', 'catalog_item.updated.v1'],
  blockedOn: ['F2 module registry/entitlements (EntitlementGate adapter)', 'F1 apps/api routes'],
};

export interface CatalogItem {
  id: string;
  sku: string;
  kind: 'product' | 'service';
  name: string;
  description: string | null;
  priceMinor: number;
  currency: string;
  stockItemId: string | null;
  stockUnitsPerItem: number | null;
  maxQuantityPerOrder: number;
  durationMinutes: number | null;
  active: boolean;
  version: number;
}

interface ItemRow {
  id: string;
  sku: string;
  kind: 'product' | 'service';
  name: string;
  description: string | null;
  price_minor: string;
  currency: string;
  stock_item_id: string | null;
  stock_units_per_item: string | null;
  max_quantity_per_order: number;
  duration_minutes: number | null;
  active: boolean;
  version: number;
}

const COLUMNS = `id, sku, kind, name, description, price_minor, currency, stock_item_id, stock_units_per_item,
  max_quantity_per_order, duration_minutes, active, version`;

function toItem(r: ItemRow): CatalogItem {
  return {
    id: r.id,
    sku: r.sku,
    kind: r.kind,
    name: r.name,
    description: r.description,
    priceMinor: fromBigint(r.price_minor),
    currency: r.currency,
    stockItemId: r.stock_item_id,
    stockUnitsPerItem: r.stock_units_per_item === null ? null : fromBigint(r.stock_units_per_item),
    maxQuantityPerOrder: r.max_quantity_per_order,
    durationMinutes: r.duration_minutes,
    active: r.active,
    version: r.version,
  };
}

const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface NewCatalogItem {
  sku: string;
  kind: 'product' | 'service';
  name: string;
  description?: string | null;
  priceMinor: number;
  currency: string;
  stockItemId?: string | null;
  stockUnitsPerItem?: number | null;
  maxQuantityPerOrder?: number;
  durationMinutes?: number | null;
}

function validateItem(input: NewCatalogItem): void {
  if (!SKU.test(input.sku)) throw validation('invalid_sku', 'sku must be 1-64 characters [A-Za-z0-9._-]');
  if (!oneOf(input.kind, ['product', 'service'])) throw validation('invalid_kind', 'kind must be product or service');
  if (input.name.trim().length < 1 || input.name.length > 200)
    throw validation('invalid_name', 'name must be 1-200 characters');
  if (input.description != null && input.description.length > 2000)
    throw validation('invalid_description', 'description too long');
  assertMinor(input.priceMinor, 'priceMinor');
  assertCurrency(input.currency);
  const max = input.maxQuantityPerOrder ?? 99;
  if (!Number.isInteger(max) || max < 1 || max > 10000)
    throw validation('invalid_max_quantity', 'maxQuantityPerOrder must be 1-10000');
  if (input.kind === 'service') {
    const d = input.durationMinutes;
    if (d == null || !Number.isInteger(d) || d < 5 || d > 1440)
      throw validation('invalid_duration', 'services need durationMinutes 5-1440');
    if (input.stockItemId != null) throw validation('invalid_stock_link', 'services do not consume stock');
  } else if (input.durationMinutes != null) {
    throw validation('invalid_duration', 'products have no duration');
  }
  if ((input.stockItemId == null) !== (input.stockUnitsPerItem == null)) {
    throw validation('invalid_stock_link', 'stockItemId and stockUnitsPerItem go together');
  }
  if (
    input.stockUnitsPerItem != null &&
    (!Number.isSafeInteger(input.stockUnitsPerItem) || input.stockUnitsPerItem <= 0)
  ) {
    throw validation('invalid_stock_link', 'stockUnitsPerItem must be a positive integer');
  }
}

// ---- Interface for other modules (same transaction) -------------------------------------------

/**
 * Items referenced by an order or booking, locked FOR SHARE so a concurrent price change waits
 * for this transaction (the snapshot taken here is the price the customer pays).
 */
export async function lockItemsForSale(
  tx: Tx,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, CatalogItem>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.query<ItemRow>(
    `SELECT ${COLUMNS} FROM app.catalog_items WHERE workspace_id = $1 AND id = ANY($2::uuid[]) FOR SHARE`,
    [workspaceId, ids],
  );
  return new Map(rows.map((r) => [r.id, toItem(r)]));
}

/** Same as lockItemsForSale without the lock, for read-only queries (availability). */
export async function readItems(
  tx: Tx,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, CatalogItem>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.query<ItemRow>(
    `SELECT ${COLUMNS} FROM app.catalog_items WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [workspaceId, ids],
  );
  return new Map(rows.map((r) => [r.id, toItem(r)]));
}

// ---- Commands ----------------------------------------------------------------------------------

export async function createCatalogItem(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: NewCatalogItem,
  meta: CommandMeta,
) {
  requirePermission(actor, 'catalog.manage');
  validateItem(input);
  return runCommand(deps, actor, 'catalog.create_item', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const settings = await loadSettings(tx, actor.workspaceId);
    if (settings.currency !== input.currency) {
      throw validation('currency_mismatch', `catalogue prices must be in the workspace currency ${settings.currency}`);
    }
    const id = randomUUID();
    let row: ItemRow;
    try {
      const result = await tx.query<ItemRow>(
        `INSERT INTO app.catalog_items (tenant_id, workspace_id, id, sku, kind, name, description, price_minor, currency,
           stock_item_id, stock_units_per_item, max_quantity_per_order, duration_minutes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING ${COLUMNS}`,
        [
          actor.tenantId,
          actor.workspaceId,
          id,
          input.sku,
          input.kind,
          input.name.trim(),
          input.description ?? null,
          input.priceMinor,
          input.currency,
          input.stockItemId ?? null,
          input.stockUnitsPerItem ?? null,
          input.maxQuantityPerOrder ?? 99,
          input.durationMinutes ?? null,
        ],
      );
      row = result.rows[0] as ItemRow;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '23505') throw conflict('duplicate_sku', 'an item with this sku already exists');
      if (code === '23503') throw notFound('stock_item');
      throw error;
    }
    const item = toItem(row);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'catalog_item.created',
      targetType: 'catalog_item',
      targetId: id,
      eventType: 'catalog_item.created.v1',
      aggregateVersion: 1,
      payload: { itemId: id, sku: item.sku, kind: item.kind, priceMinor: item.priceMinor, currency: item.currency },
    });
    return { status: 201, body: item };
  });
}

/** Change price/name/availability. Existing orders keep their price snapshots. */
export async function updateCatalogItem(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: {
    itemId: string;
    expectedVersion: number;
    name: string;
    description: string | null;
    priceMinor: number;
    maxQuantityPerOrder: number;
    active: boolean;
  },
  meta: CommandMeta,
) {
  requirePermission(actor, 'catalog.manage');
  assertMinor(input.priceMinor, 'priceMinor');
  if (input.name.trim().length < 1 || input.name.length > 200)
    throw validation('invalid_name', 'name must be 1-200 characters');
  return runCommand(deps, actor, 'catalog.update_item', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { rows } = await tx.query<ItemRow>(
      `UPDATE app.catalog_items SET name = $3, description = $4, price_minor = $5, max_quantity_per_order = $6,
              active = $7, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND version = $8 RETURNING ${COLUMNS}`,
      [
        actor.workspaceId,
        input.itemId,
        input.name.trim(),
        input.description,
        input.priceMinor,
        input.maxQuantityPerOrder,
        input.active,
        input.expectedVersion,
      ],
    );
    const row = rows[0];
    if (!row) {
      const exists = await tx.query(`SELECT 1 FROM app.catalog_items WHERE workspace_id = $1 AND id = $2`, [
        actor.workspaceId,
        input.itemId,
      ]);
      if (exists.rowCount === 0) throw notFound('catalog_item');
      throw conflict('version_conflict', 'the item was changed by someone else; reload and retry');
    }
    const item = toItem(row);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'catalog_item.updated',
      targetType: 'catalog_item',
      targetId: item.id,
      eventType: 'catalog_item.updated.v1',
      aggregateVersion: item.version,
      payload: { itemId: item.id, priceMinor: item.priceMinor, active: item.active },
    });
    return { status: 200, body: item };
  });
}

// ---- Queries -----------------------------------------------------------------------------------

/** Customers and staff see active items; managers may include inactive ones. */
export async function listCatalog(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  options: { kind?: 'product' | 'service'; includeInactive?: boolean } = {},
): Promise<CatalogItem[]> {
  requirePermission(actor, 'catalog.read');
  const includeInactive = options.includeInactive === true && hasModulePermission(actor, 'catalog.manage');
  return runQuery(deps, actor, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { rows } = await tx.query<ItemRow>(
      `SELECT ${COLUMNS} FROM app.catalog_items
        WHERE workspace_id = $1 AND ($2::boolean OR active) AND ($3::text IS NULL OR kind = $3)
        ORDER BY kind, name, id LIMIT 500`,
      [actor.workspaceId, includeInactive, options.kind ?? null],
    );
    // The link to internal stock is operational data: only staff who read inventory see it.
    const showStock = hasModulePermission(actor, 'inventory.read');
    return rows.map((r) => {
      const item = toItem(r);
      return showStock ? item : { ...item, stockItemId: null, stockUnitsPerItem: null };
    });
  });
}
