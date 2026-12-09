-- migrate:up
-- Phase 03 (F3), part 3: Orders (#19), Reservations (#14) with Calendar availability (#13), and
-- Reminders (#15). Conventions: see 20261210090000_mod_operations_settings_customers.sql.

-- 1. Orders (#19) ----------------------------------------------------------------------------------
-- Per-workspace human-readable order numbers. The row lock serializes number allocation per workspace.
CREATE TABLE app.order_counters (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  last_number bigint NOT NULL CHECK (last_number >= 0),
  PRIMARY KEY (workspace_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id)
);

CREATE TABLE app.orders (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  number bigint NOT NULL CHECK (number > 0),
  customer_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('portal', 'staff')),
  -- State machine (modules/orders/src/state.ts is the single source of the allowed transitions):
  --   submitted -> confirmed | rejected | cancelled
  --   confirmed -> in_progress | cancelled
  --   in_progress -> completed | cancelled
  status text NOT NULL CHECK (status IN ('submitted', 'confirmed', 'in_progress', 'completed', 'cancelled', 'rejected')),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  customer_note text NULL CHECK (customer_note IS NULL OR length(customer_note) <= 1000),
  status_reason text NULL CHECK (status_reason IS NULL OR length(status_reason) <= 500),
  -- Stock is consumed at confirmation and reversed at cancellation of a confirmed order.
  stock_consumed boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, number),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES app.customer_profiles (workspace_id, id),
  CHECK (status NOT IN ('submitted', 'rejected') OR NOT stock_consumed)
);
CREATE INDEX orders_queue_idx ON app.orders (workspace_id, status, created_at, id);
CREATE INDEX orders_customer_idx ON app.orders (workspace_id, customer_id, created_at DESC);

-- Immutable price snapshots: lines are written once with the order and never updated.
CREATE TABLE app.order_items (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  order_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 500),
  catalog_item_id uuid NOT NULL,
  sku_snapshot text NOT NULL,
  name_snapshot text NOT NULL,
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  line_total_minor bigint NOT NULL,
  stock_item_id uuid NULL,
  stock_units bigint NULL CHECK (stock_units IS NULL OR stock_units > 0),
  PRIMARY KEY (workspace_id, order_id, line_no),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, order_id) REFERENCES app.orders (workspace_id, id),
  FOREIGN KEY (workspace_id, catalog_item_id) REFERENCES app.catalog_items (workspace_id, id),
  CHECK (line_total_minor = unit_price_minor * quantity),
  CHECK ((stock_item_id IS NULL) = (stock_units IS NULL))
);
CREATE TRIGGER order_items_append_only BEFORE UPDATE OR DELETE ON app.order_items
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- Customer-visible status timeline (append-only).
CREATE TABLE app.order_status_changes (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  order_id uuid NOT NULL,
  from_status text NULL,
  to_status text NOT NULL,
  actor_id uuid NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, order_id) REFERENCES app.orders (workspace_id, id)
);
CREATE INDEX order_status_changes_order_idx ON app.order_status_changes (workspace_id, order_id, occurred_at);
CREATE TRIGGER order_status_changes_append_only BEFORE UPDATE OR DELETE ON app.order_status_changes
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 2. Reservations (#14) and Calendar (#13) -------------------------------------------------------
-- A bookable resource is exclusive: at most one confirmed booking at any instant.
CREATE TABLE app.bookable_resources (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('staff', 'room', 'equipment', 'table', 'other')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id)
);

ALTER TABLE app.opening_hours
  ADD FOREIGN KEY (workspace_id, resource_id) REFERENCES app.bookable_resources (workspace_id, id);

CREATE TABLE app.bookings (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  resource_id uuid NOT NULL,
  service_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show')),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  customer_note text NULL CHECK (customer_note IS NULL OR length(customer_note) <= 1000),
  cancelled_by uuid NULL,
  cancel_reason text NULL CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, resource_id) REFERENCES app.bookable_resources (workspace_id, id),
  FOREIGN KEY (workspace_id, service_id) REFERENCES app.catalog_items (workspace_id, id),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES app.customer_profiles (workspace_id, id),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '24 hours'),
  CHECK ((status = 'cancelled') = (cancelled_by IS NOT NULL)),
  -- The double-booking invariant lives in the database, so concurrent requests cannot both win.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    workspace_id WITH =, resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'confirmed')
);
CREATE INDEX bookings_calendar_idx ON app.bookings (workspace_id, starts_at, id);
CREATE INDEX bookings_customer_idx ON app.bookings (workspace_id, customer_id, starts_at DESC);

-- Staff-only notes on a booking ('internal'), or author-only ('private'). Never shown to customers.
CREATE TABLE app.booking_notes (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  booking_id uuid NOT NULL,
  author_id uuid NOT NULL,
  visibility text NOT NULL CHECK (visibility IN ('internal', 'private')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, booking_id) REFERENCES app.bookings (workspace_id, id)
);

-- 3. Reminders (#15) -------------------------------------------------------------------------------
-- One reminder per booking and kind. Delivered by apps/worker (role app_worker) after commit;
-- delivery is at least once and deduplicated by app.notifications (recipient, source_key).
CREATE TABLE app.booking_reminders (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  booking_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('before_start')),
  recipient_user_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claimed_until timestamptz NULL,
  claim_token uuid NULL,
  sent_at timestamptz NULL,
  last_error text NULL CHECK (last_error IS NULL OR length(last_error) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, booking_id, kind),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, booking_id) REFERENCES app.bookings (workspace_id, id),
  FOREIGN KEY (workspace_id, recipient_user_id) REFERENCES app.memberships (workspace_id, user_id),
  CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);
CREATE INDEX booking_reminders_due_idx ON app.booking_reminders (due_at, id) WHERE status = 'scheduled';

-- 4. Row-level security ----------------------------------------------------------------------------
ALTER TABLE app.order_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_counters FORCE ROW LEVEL SECURITY;
ALTER TABLE app.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.orders FORCE ROW LEVEL SECURITY;
ALTER TABLE app.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_items FORCE ROW LEVEL SECURITY;
ALTER TABLE app.order_status_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_status_changes FORCE ROW LEVEL SECURITY;
ALTER TABLE app.bookable_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.bookable_resources FORCE ROW LEVEL SECURITY;
ALTER TABLE app.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.bookings FORCE ROW LEVEL SECURITY;
ALTER TABLE app.booking_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.booking_notes FORCE ROW LEVEL SECURITY;
ALTER TABLE app.booking_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.booking_reminders FORCE ROW LEVEL SECURITY;

CREATE POLICY order_counters_rw ON app.order_counters FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY orders_rw ON app.orders FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY order_items_select ON app.order_items FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY order_items_insert ON app.order_items FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY order_status_changes_select ON app.order_status_changes FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY order_status_changes_insert ON app.order_status_changes FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY bookable_resources_rw ON app.bookable_resources FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY bookings_rw ON app.bookings FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY booking_notes_select ON app.booking_notes FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id()
    AND (visibility = 'internal' OR author_id = app.current_user_id()));
CREATE POLICY booking_notes_insert ON app.booking_notes FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id()
    AND author_id = app.current_user_id());
CREATE POLICY booking_reminders_rw ON app.booking_reminders FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
-- The reminder worker scans due reminders across workspaces by design (like the outbox publisher);
-- column grants below keep it to delivery state. It reads no booking content.
CREATE POLICY booking_reminders_worker ON app.booking_reminders FOR ALL TO app_worker
  USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE (last_number) ON app.order_counters TO app_runtime;
GRANT SELECT, INSERT ON app.orders TO app_runtime;
GRANT UPDATE (status, status_reason, stock_consumed, updated_at, version) ON app.orders TO app_runtime;
GRANT SELECT, INSERT ON app.order_items TO app_runtime;
GRANT SELECT, INSERT ON app.order_status_changes TO app_runtime;
GRANT SELECT, INSERT ON app.bookable_resources TO app_runtime;
GRANT UPDATE (name, active, updated_at, version) ON app.bookable_resources TO app_runtime;
GRANT SELECT, INSERT ON app.bookings TO app_runtime;
GRANT UPDATE (resource_id, starts_at, ends_at, status, cancelled_by, cancel_reason, updated_at, version)
  ON app.bookings TO app_runtime;
GRANT SELECT, INSERT ON app.booking_notes TO app_runtime;
GRANT SELECT, INSERT ON app.booking_reminders TO app_runtime;
GRANT UPDATE (due_at, status, attempts, claimed_until, claim_token, sent_at, last_error, updated_at)
  ON app.booking_reminders TO app_runtime;
GRANT SELECT ON app.booking_reminders TO app_worker;
GRANT UPDATE (status, attempts, claimed_until, claim_token, sent_at, last_error, updated_at)
  ON app.booking_reminders TO app_worker;

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP TABLE app.booking_reminders, app.booking_notes, app.bookings, app.order_status_changes, app.order_items,
  app.orders, app.order_counters;
ALTER TABLE app.opening_hours DROP CONSTRAINT opening_hours_workspace_id_resource_id_fkey;
DROP TABLE app.bookable_resources;
