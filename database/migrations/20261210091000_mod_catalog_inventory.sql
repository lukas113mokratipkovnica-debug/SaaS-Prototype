-- migrate:up
-- Phase 03 (F3), part 2: Stock Management (#25) and Digital Catalogue (#20).
-- Conventions: see 20261210090000_mod_operations_settings_customers.sql.

-- 1. Stock Management (#25) ------------------------------------------------------------------------
-- stock_items.on_hand is a projection of the append-only movement ledger, updated in the same
-- transaction as the movement. Reconciliation: on_hand = sum(quantity_delta) for every item
-- (tests/integration/f3-*.test.ts). Corrections are compensating movements, never deletions.
CREATE TABLE app.stock_items (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  sku text NOT NULL CHECK (sku ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- Base unit of the integer quantities: pieces, grams, millilitres.
  unit text NOT NULL CHECK (unit IN ('pcs', 'g', 'ml')),
  on_hand bigint NOT NULL DEFAULT 0,
  reorder_threshold bigint NOT NULL DEFAULT 0 CHECK (reorder_threshold >= 0),
  reorder_quantity bigint NOT NULL DEFAULT 0 CHECK (reorder_quantity >= 0),
  allow_negative boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, sku),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  -- Backstop for the conditional UPDATE in modules/inventory: no unauthorized negative stock.
  CONSTRAINT stock_items_no_negative CHECK (allow_negative OR on_hand >= 0)
);

CREATE TABLE app.stock_movements (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  stock_item_id uuid NOT NULL,
  quantity_delta bigint NOT NULL CHECK (quantity_delta <> 0),
  reason text NOT NULL CHECK (reason IN ('receipt', 'order_consumption', 'order_reversal', 'adjustment', 'correction')),
  -- What caused the movement (an order, a delivery note, a stock count). Order movements carry the order id.
  reference_type text NOT NULL CHECK (reference_type IN ('order', 'receipt', 'stock_count', 'manual')),
  reference_id text NOT NULL CHECK (length(reference_id) BETWEEN 1 AND 128),
  -- Correction movements point to the movement they compensate.
  corrects_movement_id uuid NULL,
  note text NULL CHECK (note IS NULL OR length(note) <= 500),
  actor_type text NOT NULL CHECK (actor_type IN ('user', 'service', 'agent', 'system')),
  actor_id uuid NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, stock_item_id) REFERENCES app.stock_items (workspace_id, id),
  FOREIGN KEY (workspace_id, corrects_movement_id) REFERENCES app.stock_movements (workspace_id, id),
  CHECK ((reason = 'correction') = (corrects_movement_id IS NOT NULL)),
  CHECK (reason NOT IN ('order_consumption', 'order_reversal') OR reference_type = 'order'),
  CHECK (reason <> 'order_consumption' OR quantity_delta < 0),
  CHECK (reason <> 'order_reversal' OR quantity_delta > 0),
  CHECK (reason <> 'receipt' OR quantity_delta > 0)
);
-- An order consumes (and reverses) each stock item at most once: no double decrement on retries.
CREATE UNIQUE INDEX stock_movements_order_once_idx ON app.stock_movements (workspace_id, stock_item_id, reason, reference_id)
  WHERE reason IN ('order_consumption', 'order_reversal');
-- A movement is corrected at most once.
CREATE UNIQUE INDEX stock_movements_correct_once_idx ON app.stock_movements (workspace_id, corrects_movement_id)
  WHERE corrects_movement_id IS NOT NULL;
CREATE INDEX stock_movements_item_idx ON app.stock_movements (workspace_id, stock_item_id, occurred_at DESC);

CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON app.stock_movements
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON app.stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- 2. Digital Catalogue (#20) -----------------------------------------------------------------------
CREATE TABLE app.catalog_items (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  sku text NOT NULL CHECK (sku ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  kind text NOT NULL CHECK (kind IN ('product', 'service')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  description text NULL CHECK (description IS NULL OR length(description) <= 2000),
  price_minor bigint NOT NULL CHECK (price_minor >= 0 AND price_minor <= 100000000000),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- Products may consume one stock item per unit sold (stock_units_per_item base units).
  stock_item_id uuid NULL,
  stock_units_per_item bigint NULL CHECK (stock_units_per_item IS NULL OR stock_units_per_item > 0),
  max_quantity_per_order integer NOT NULL DEFAULT 99 CHECK (max_quantity_per_order BETWEEN 1 AND 10000),
  -- Services are booked as appointments of this length.
  duration_minutes integer NULL CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 5 AND 1440),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, sku),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, stock_item_id) REFERENCES app.stock_items (workspace_id, id),
  CHECK ((stock_item_id IS NULL) = (stock_units_per_item IS NULL)),
  CHECK (kind = 'product' OR stock_item_id IS NULL),
  CHECK ((kind = 'service') = (duration_minutes IS NOT NULL))
);
CREATE INDEX catalog_items_listing_idx ON app.catalog_items (workspace_id, active, kind, name, id);

-- 3. Row-level security ----------------------------------------------------------------------------
ALTER TABLE app.stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.stock_items FORCE ROW LEVEL SECURITY;
ALTER TABLE app.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.stock_movements FORCE ROW LEVEL SECURITY;
ALTER TABLE app.catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.catalog_items FORCE ROW LEVEL SECURITY;

CREATE POLICY stock_items_rw ON app.stock_items FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY stock_movements_select ON app.stock_movements FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY stock_movements_insert ON app.stock_movements FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY catalog_items_rw ON app.catalog_items FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());

GRANT SELECT, INSERT ON app.stock_items TO app_runtime;
-- on_hand changes only together with a ledger row (modules/inventory); there is no other writer.
GRANT UPDATE (name, on_hand, reorder_threshold, reorder_quantity, allow_negative, updated_at, version)
  ON app.stock_items TO app_runtime;
GRANT SELECT, INSERT ON app.stock_movements TO app_runtime;
GRANT SELECT, INSERT ON app.catalog_items TO app_runtime;
GRANT UPDATE (name, description, price_minor, max_quantity_per_order, duration_minutes, active, updated_at, version)
  ON app.catalog_items TO app_runtime;

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP TABLE app.catalog_items, app.stock_movements, app.stock_items;
