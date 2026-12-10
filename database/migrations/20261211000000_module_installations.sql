-- migrate:up
-- F2 slice 3: plans and entitlements (platform data), tenant subscriptions, workspace module
-- installations with their history, and usage counters (ADR-0020 §5–§7).
--
-- Platform data (plans, plan modules, plan quotas) has no tenant rows and no RLS, like the registry.
-- Written only by the registry pipeline (app_migrator). app_runtime reads it.
-- Tenant data is forced under RLS on tenant_id and, for workspace rows, workspace_id.

-- 1. Plans and entitlements (platform data) -------------------------------------------------------
CREATE TABLE app.plans (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9-]{1,63}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  pre_release_allowed boolean NOT NULL DEFAULT false,
  introduced_in uuid NOT NULL REFERENCES app.registry_releases (id)
);

CREATE TABLE app.plan_modules (
  plan_key text NOT NULL REFERENCES app.plans (key),
  module_id text NOT NULL REFERENCES app.modules (id),
  PRIMARY KEY (plan_key, module_id)
);

CREATE TABLE app.plan_quotas (
  plan_key text NOT NULL REFERENCES app.plans (key),
  quota_key text NOT NULL CHECK (quota_key ~ '^[a-z][a-z0-9_.]{0,62}$'),
  limit_value bigint NOT NULL CHECK (limit_value >= 0),
  PRIMARY KEY (plan_key, quota_key)
);

CREATE TRIGGER plans_append_only BEFORE UPDATE OR DELETE ON app.plans
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER plan_modules_append_only BEFORE UPDATE OR DELETE ON app.plan_modules
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER plan_quotas_append_only BEFORE UPDATE OR DELETE ON app.plan_quotas
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

GRANT SELECT ON app.plans, app.plan_modules, app.plan_quotas TO app_runtime;

-- 2. Tenant subscription (one per tenant; the row lock serializes entitlement and quota changes) ---
CREATE TABLE app.tenant_subscriptions (
  tenant_id uuid PRIMARY KEY REFERENCES app.tenants (id),
  plan_key text NOT NULL REFERENCES app.plans (key),
  status text NOT NULL CHECK (status IN ('active', 'suspended')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE app.tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tenant_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_subscriptions_rw ON app.tenant_subscriptions FOR ALL TO app_runtime
  USING (tenant_id = app.current_tenant_id())
  WITH CHECK (tenant_id = app.current_tenant_id());
GRANT SELECT, INSERT ON app.tenant_subscriptions TO app_runtime;
GRANT UPDATE (updated_at) ON app.tenant_subscriptions TO app_runtime;

-- 3. Module installations (one row per workspace and module; a retired row keeps its data) --------
CREATE TABLE app.module_installations (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  module_id text NOT NULL,
  module_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('installing', 'active', 'disabled', 'failed', 'retired')),
  config jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(config) = 'object'),
  grants jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(grants) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, module_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (module_id, module_version) REFERENCES app.module_versions (module_id, version)
);

ALTER TABLE app.module_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.module_installations FORCE ROW LEVEL SECURITY;
CREATE POLICY module_installations_rw ON app.module_installations FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
GRANT SELECT, INSERT ON app.module_installations TO app_runtime;
GRANT UPDATE (module_version, status, config, grants, version, updated_at) ON app.module_installations TO app_runtime;

-- 4. Installation history (append-only) ----------------------------------------------------------
CREATE TABLE app.module_installation_events (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  installation_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('install', 'enable', 'disable', 'retire', 'configure', 'upgrade')),
  from_status text CHECK (from_status IN ('installing', 'active', 'disabled', 'failed', 'retired')),
  to_status text NOT NULL CHECK (to_status IN ('installing', 'active', 'disabled', 'failed', 'retired')),
  module_version text NOT NULL,
  actor_user_id uuid NOT NULL,
  correlation_id text NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, installation_id) REFERENCES app.module_installations (workspace_id, id)
);

ALTER TABLE app.module_installation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.module_installation_events FORCE ROW LEVEL SECURITY;
CREATE POLICY module_installation_events_rw ON app.module_installation_events FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE TRIGGER module_installation_events_append_only BEFORE UPDATE OR DELETE ON app.module_installation_events
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
GRANT SELECT, INSERT ON app.module_installation_events TO app_runtime;

-- 5. Usage counters: an atomic conditional UPDATE keeps used <= limit (no overshoot) -------------
CREATE TABLE app.usage_counters (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  quota_key text NOT NULL CHECK (quota_key ~ '^[a-z][a-z0-9_.]{0,62}$'),
  period_start date NOT NULL,
  used bigint NOT NULL DEFAULT 0 CHECK (used >= 0),
  limit_value bigint NOT NULL CHECK (limit_value >= 0),
  PRIMARY KEY (workspace_id, quota_key, period_start),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  CHECK (used <= limit_value)
);

ALTER TABLE app.usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.usage_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY usage_counters_rw ON app.usage_counters FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
GRANT SELECT, INSERT ON app.usage_counters TO app_runtime;
GRANT UPDATE (used) ON app.usage_counters TO app_runtime;

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP TABLE app.usage_counters, app.module_installation_events, app.module_installations,
  app.tenant_subscriptions, app.plan_quotas, app.plan_modules, app.plans;
