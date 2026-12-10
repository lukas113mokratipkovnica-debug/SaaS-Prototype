-- migrate:up
-- F6 evaluation registry (TASK-0030): frozen evaluation suites, server-computed runs, promotion
-- gate decisions, the active subject per suite key with one-step rollback, and a promotion log.
-- Every table is workspace-scoped with forced RLS. Suites, runs, decisions and the log are
-- append-only for every role (trigger), so a frozen suite and its results cannot be edited after
-- the fact. Subjects are server-known forecaster specs; no code, model or URL is stored or run.

CREATE TABLE app.eval_suites (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  suite_key text NOT NULL CHECK (suite_key ~ '^[a-z][a-z0-9_.-]{0,62}$'),
  version integer NOT NULL CHECK (version BETWEEN 1 AND 100000),
  subject_kind text NOT NULL CHECK (subject_kind IN ('forecaster')),
  primary_metric text NOT NULL CHECK (primary_metric IN ('mae')),
  guard_metric text NOT NULL CHECK (guard_metric IN ('rmse')),
  min_points integer NOT NULL CHECK (min_points >= 1),
  min_improvement_bp integer NOT NULL CHECK (min_improvement_bp BETWEEN 1 AND 10000),
  max_guard_regression_bp integer NOT NULL CHECK (max_guard_regression_bp BETWEEN 0 AND 10000),
  -- The frozen cases (series and backtest config) and their SHA-256 over the canonical JSON.
  cases jsonb NOT NULL CHECK (octet_length(cases::text) <= 1048576),
  cases_sha256 text NOT NULL CHECK (cases_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, suite_key, version),
  -- Target of the run foreign key below: a run must carry its suite's own digest.
  UNIQUE (workspace_id, id, cases_sha256),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES app.memberships (workspace_id, user_id)
);

CREATE TABLE app.eval_runs (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  suite_id uuid NOT NULL,
  cases_sha256 text NOT NULL,
  subject_ref text NOT NULL CHECK (length(subject_ref) BETWEEN 1 AND 120),
  subject jsonb NOT NULL CHECK (octet_length(subject::text) <= 4096),
  points integer NOT NULL CHECK (points >= 1),
  -- NaN sorts above infinity in PostgreSQL, so these checks also refuse NaN.
  primary_value double precision NOT NULL CHECK (primary_value >= 0 AND primary_value < 'Infinity'),
  guard_value double precision NOT NULL CHECK (guard_value >= 0 AND guard_value < 'Infinity'),
  metrics jsonb NOT NULL CHECK (octet_length(metrics::text) <= 4096),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, id, suite_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, suite_id, cases_sha256) REFERENCES app.eval_suites (workspace_id, id, cases_sha256)
);

CREATE TABLE app.eval_decisions (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  suite_id uuid NOT NULL,
  baseline_run_id uuid NOT NULL,
  candidate_run_id uuid NOT NULL,
  baseline_ref text NOT NULL,
  candidate_ref text NOT NULL,
  eligible boolean NOT NULL,
  reasons text[] NOT NULL CHECK (cardinality(reasons) <= 10),
  improvement_bp integer NULL CHECK (improvement_bp IS NULL OR improvement_bp BETWEEN -1000000 AND 10000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, suite_id) REFERENCES app.eval_suites (workspace_id, id),
  -- Both runs belong to the decision's suite.
  FOREIGN KEY (workspace_id, baseline_run_id, suite_id) REFERENCES app.eval_runs (workspace_id, id, suite_id),
  FOREIGN KEY (workspace_id, candidate_run_id, suite_id) REFERENCES app.eval_runs (workspace_id, id, suite_id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES app.memberships (workspace_id, user_id),
  CHECK (baseline_run_id <> candidate_run_id),
  CHECK (eligible = (cardinality(reasons) = 0))
);

-- The subject in use for a suite key. No row means the default baseline (naive).
CREATE TABLE app.eval_active (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  suite_key text NOT NULL CHECK (suite_key ~ '^[a-z][a-z0-9_.-]{0,62}$'),
  subject jsonb NOT NULL CHECK (octet_length(subject::text) <= 4096),
  subject_ref text NOT NULL CHECK (length(subject_ref) BETWEEN 1 AND 120),
  decision_id uuid NULL,
  previous_subject jsonb NULL CHECK (previous_subject IS NULL OR octet_length(previous_subject::text) <= 4096),
  previous_ref text NULL CHECK (previous_ref IS NULL OR length(previous_ref) BETWEEN 1 AND 120),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, suite_key),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, decision_id) REFERENCES app.eval_decisions (workspace_id, id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES app.memberships (workspace_id, user_id),
  CHECK ((previous_subject IS NULL) = (previous_ref IS NULL))
);

CREATE TABLE app.eval_promotions (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  suite_key text NOT NULL,
  action text NOT NULL CHECK (action IN ('promote', 'rollback')),
  decision_id uuid NULL,
  from_ref text NOT NULL,
  to_ref text NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  -- A decision is applied at most once.
  UNIQUE (workspace_id, decision_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, decision_id) REFERENCES app.eval_decisions (workspace_id, id),
  FOREIGN KEY (workspace_id, actor_id) REFERENCES app.memberships (workspace_id, user_id),
  CHECK ((action = 'promote') = (decision_id IS NOT NULL))
);

CREATE INDEX eval_decisions_suite_idx ON app.eval_decisions (workspace_id, suite_id, created_at DESC);
CREATE INDEX eval_promotions_key_idx ON app.eval_promotions (workspace_id, suite_key, created_at DESC);

-- Append-only for every role, the table owner included: frozen means frozen.
CREATE FUNCTION app.eval_append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
REVOKE ALL ON FUNCTION app.eval_append_only() FROM PUBLIC;
CREATE TRIGGER eval_suites_append_only BEFORE UPDATE OR DELETE ON app.eval_suites
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();
CREATE TRIGGER eval_runs_append_only BEFORE UPDATE OR DELETE ON app.eval_runs
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();
CREATE TRIGGER eval_decisions_append_only BEFORE UPDATE OR DELETE ON app.eval_decisions
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();
CREATE TRIGGER eval_promotions_append_only BEFORE UPDATE OR DELETE ON app.eval_promotions
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();

ALTER TABLE app.eval_suites ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.eval_suites FORCE ROW LEVEL SECURITY;
ALTER TABLE app.eval_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.eval_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE app.eval_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.eval_decisions FORCE ROW LEVEL SECURITY;
ALTER TABLE app.eval_active ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.eval_active FORCE ROW LEVEL SECURITY;
ALTER TABLE app.eval_promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.eval_promotions FORCE ROW LEVEL SECURITY;

CREATE POLICY eval_suites_select ON app.eval_suites FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_suites_insert ON app.eval_suites FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_runs_select ON app.eval_runs FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_runs_insert ON app.eval_runs FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_decisions_select ON app.eval_decisions FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_decisions_insert ON app.eval_decisions FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_active_rw ON app.eval_active FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_promotions_select ON app.eval_promotions FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY eval_promotions_insert ON app.eval_promotions FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());

GRANT SELECT, INSERT ON app.eval_suites, app.eval_runs, app.eval_decisions, app.eval_promotions TO app_runtime;
GRANT SELECT, INSERT ON app.eval_active TO app_runtime;
GRANT UPDATE (subject, subject_ref, decision_id, previous_subject, previous_ref, version, updated_by, updated_at)
  ON app.eval_active TO app_runtime;

-- migrate:down
DROP TABLE app.eval_promotions, app.eval_active, app.eval_decisions, app.eval_runs, app.eval_suites;
DROP FUNCTION app.eval_append_only();
