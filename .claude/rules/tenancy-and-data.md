---
paths:
  - 'database/**'
  - 'core/**'
  - 'modules/**'
  - 'apps/api/**'
  - 'apps/worker/**'
  - 'packages/contracts/**'
---

# Tenancy and data rules

- Tenant = commercial/billing boundary (organization). Workspace = operational boundary. One tenant has 1..N workspaces.
- Tenant/workspace context is derived from the verified identity plus a server-side membership lookup. Never from a request header, body field, URL parameter alone, or model output.
- Every tenant-scoped table: `workspace_id uuid NOT NULL`; primary key or unique key `(workspace_id, id)`; foreign keys to other tenant tables are composite `(workspace_id, <fk>)`; `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`; policy `USING` and `WITH CHECK` on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`.
- Set the context per transaction: `SELECT set_config('app.workspace_id', $1, true)` after the membership check. Never use session-level `SET` with a pooled connection.
- Database roles: `app_migrator` owns schema objects and runs migrations; `app_runtime` is NOSUPERUSER, NOBYPASSRLS, owns nothing, and gets only the grants it needs. Tests connect as `app_runtime`.
- Append-only tables (audit_logs, usage_ledger, stock_movements, action_receipts, processed_events) grant INSERT/SELECT only.
- Money: integer minor units + ISO 4217 currency. Never floats. Quantities with explicit precision.
- Time: `timestamptz` in UTC; business time zone stored separately as an IANA name; test DST transitions.
- Business write + action receipt + outbox event in one transaction. External side effects happen after commit, from the outbox, with idempotency keys and reconciliation; never promise exactly-once for external systems.
- Migrations are plain SQL (dbmate), additive (expand/contract). Never edit an applied migration. Destructive changes need an ADR and approval.
- Every new table, query, cache key, storage object, event, or vector query must have a cross-tenant negative test.
