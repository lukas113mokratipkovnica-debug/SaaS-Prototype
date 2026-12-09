-- migrate:up
-- F2 slice 4: zero-touch provisioning saga state (ADR-0020 §8). One run per workspace. Each
-- completed step is recorded once, so a repeated or resumed run never repeats a step.
-- Tenant data: forced RLS on tenant_id and workspace_id, like the other tenant tables.

-- 1. Runs ----------------------------------------------------------------------------------------
CREATE TABLE app.provisioning_runs (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  template_id text NOT NULL,
  template_version text NOT NULL,
  plan_key text NOT NULL REFERENCES app.plans (key),
  status text NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  current_step text CHECK (current_step IS NULL OR length(current_step) <= 64),
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (template_id, template_version) REFERENCES app.template_versions (template_id, version),
  CHECK (attempts <= max_attempts)
);

ALTER TABLE app.provisioning_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.provisioning_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY provisioning_runs_rw ON app.provisioning_runs FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
GRANT SELECT, INSERT ON app.provisioning_runs TO app_runtime;
GRANT UPDATE (status, attempts, current_step, last_error, updated_at, version) ON app.provisioning_runs TO app_runtime;

-- 2. Completed steps (append-only) ----------------------------------------------------------------
CREATE TABLE app.provisioning_steps (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  run_id uuid NOT NULL,
  step text NOT NULL CHECK (step IN (
    'workspace', 'subscription', 'modules', 'configuration',
    'assistant_profiles', 'memory_namespace', 'readiness')),
  outcome text NOT NULL CHECK (outcome IN ('done', 'skipped')),
  attempt integer NOT NULL CHECK (attempt >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, run_id, step),
  FOREIGN KEY (workspace_id, run_id) REFERENCES app.provisioning_runs (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id)
);

ALTER TABLE app.provisioning_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.provisioning_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY provisioning_steps_rw ON app.provisioning_steps FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE TRIGGER provisioning_steps_append_only BEFORE UPDATE OR DELETE ON app.provisioning_steps
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
GRANT SELECT, INSERT ON app.provisioning_steps TO app_runtime;

-- migrate:down
-- Development only (scripts/dbmate.mjs). Never run against shared data.
DROP TABLE IF EXISTS app.provisioning_steps;
DROP TABLE IF EXISTS app.provisioning_runs;
