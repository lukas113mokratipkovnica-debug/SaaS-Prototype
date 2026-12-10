-- migrate:up
-- Phase 03 (F3) hardening after the independent security review (thread fgto52, 2026-12-09).
-- Additive only: new constraints and a narrower worker policy.

-- L3: keep every stock level an exact JS number (|on_hand| <= 1e15, well inside 2^53).
-- The module checks the bound first (stock_out_of_range); this constraint is the backstop.
ALTER TABLE app.stock_items
  ADD CONSTRAINT stock_items_on_hand_bounds CHECK (on_hand BETWEEN -1000000000000000 AND 1000000000000000);

-- Info: the reminder worker may only create reminder notifications. Its context comes from the
-- reminder row, so the workspace check alone does not limit what it inserts.
ALTER POLICY notifications_worker_insert ON app.notifications
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id()
    AND kind = 'booking.reminder');

-- migrate:down
-- Development only.
ALTER POLICY notifications_worker_insert ON app.notifications
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
ALTER TABLE app.stock_items DROP CONSTRAINT stock_items_on_hand_bounds;
