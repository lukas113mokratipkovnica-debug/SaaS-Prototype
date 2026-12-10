-- migrate:up
-- Foundation schema for tenant-scoped application objects.
-- Owner: app_migrator (the role running migrations). The runtime role gets USAGE only;
-- every table added later grants privileges explicitly (no default privileges), so
-- append-only tables can stay INSERT/SELECT-only.

CREATE SCHEMA app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO app_runtime;

-- Transaction-local tenant context. Set with:
--   SELECT set_config('app.workspace_id', $1, true)
-- after the server-side membership check. Returns NULL when unset, so RLS policies
-- built on it deny by default.
CREATE FUNCTION app.current_workspace_id() RETURNS uuid
  LANGUAGE sql
  STABLE
  PARALLEL SAFE
  SET search_path = pg_catalog
AS $$
  SELECT nullif(current_setting('app.workspace_id', true), '')::uuid
$$;

REVOKE ALL ON FUNCTION app.current_workspace_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_workspace_id() TO app_runtime;

COMMENT ON SCHEMA app IS 'Application schema. Tenant tables: workspace_id NOT NULL, (workspace_id, id) keys, RLS enabled and forced.';
COMMENT ON FUNCTION app.current_workspace_id() IS 'Transaction-local workspace context for RLS policies; NULL (deny) when unset.';

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP FUNCTION app.current_workspace_id();
DROP SCHEMA app;
