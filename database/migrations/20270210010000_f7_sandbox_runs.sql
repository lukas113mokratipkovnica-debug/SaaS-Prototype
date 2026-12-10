-- migrate:up
-- F7 sandbox execution records (TASK-0038, F7-02): one append-only row per command run, refusal or
-- reaped sandbox, tied to a proposal and the engineering agent that asked for it. Output stays out
-- of the database; only its SHA-256 is kept. Forced RLS.

CREATE TABLE app.sandbox_runs (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  agent_profile_id uuid NOT NULL,
  sandbox_id text NOT NULL CHECK (length(sandbox_id) BETWEEN 1 AND 80),
  role_id text NOT NULL CHECK (role_id ~ '^[a-z][a-z_]{1,40}$'),
  command_id text NULL CHECK (command_id IS NULL OR command_id ~ '^[a-z][a-z_]{1,40}$'),
  spec_sha256 text NOT NULL CHECK (spec_sha256 ~ '^[0-9a-f]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'limit_hit', 'refused', 'reaped', 'provider_error')),
  exit_code integer NULL CHECK (exit_code IS NULL OR exit_code BETWEEN -1 AND 255),
  limit_hit text NULL CHECK (limit_hit IS NULL OR limit_hit IN ('wall_time', 'memory', 'processes', 'disk')),
  duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 0 AND 86400000),
  output_sha256 text NULL CHECK (output_sha256 IS NULL OR output_sha256 ~ '^[0-9a-f]{64}$'),
  reason text NULL CHECK (reason IS NULL OR length(reason) <= 300),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, proposal_id) REFERENCES app.expansion_proposals (workspace_id, id),
  FOREIGN KEY (workspace_id, agent_profile_id) REFERENCES app.agent_profiles (workspace_id, id),
  FOREIGN KEY (workspace_id, recorded_by) REFERENCES app.memberships (workspace_id, user_id)
);

CREATE INDEX sandbox_runs_proposal_idx ON app.sandbox_runs (workspace_id, proposal_id, created_at DESC);

CREATE TRIGGER sandbox_runs_append_only BEFORE UPDATE OR DELETE ON app.sandbox_runs
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();

ALTER TABLE app.sandbox_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.sandbox_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY sandbox_runs_select ON app.sandbox_runs FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY sandbox_runs_insert ON app.sandbox_runs FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
GRANT SELECT, INSERT ON app.sandbox_runs TO app_runtime;

-- migrate:down
DROP TABLE app.sandbox_runs;
