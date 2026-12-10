-- migrate:up
-- F7 expansion proposals (TASK-0038, F7-05): a proposed change, the checks run against it, and the
-- human decision. Checks and decisions are append-only for every role; the proposal row only moves
-- forward through its status by server code. A failed or missing check blocks approval, and the
-- member who owns or wrote a proposal can never approve it. Approval makes a release candidate; it
-- deploys nothing. Forced RLS on every table.

CREATE TABLE app.expansion_proposals (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 140),
  problem text NOT NULL CHECK (length(problem) BETWEEN 10 AND 4000),
  justification text NOT NULL CHECK (length(justification) BETWEEN 10 AND 4000),
  scope text NOT NULL CHECK (length(scope) BETWEEN 3 AND 2000),
  expected_value text NOT NULL CHECK (length(expected_value) BETWEEN 3 AND 2000),
  budget_micro bigint NOT NULL CHECK (budget_micro BETWEEN 0 AND 1000000000000),
  -- Who wrote it: a member, or an assistant profile on whose behalf a member filed it.
  author_kind text NOT NULL CHECK (author_kind IN ('user', 'agent')),
  author_profile_id uuid NULL,
  owner_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'checks_failed', 'approved', 'rejected', 'withdrawn')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, owner_user_id) REFERENCES app.memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, author_profile_id) REFERENCES app.agent_profiles (workspace_id, id),
  CHECK ((author_kind = 'agent') = (author_profile_id IS NOT NULL))
);

CREATE TABLE app.expansion_checks (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('unit', 'integration', 'security', 'dependency', 'performance', 'independent_evaluation')),
  outcome text NOT NULL CHECK (outcome IN ('passed', 'failed')),
  -- Digest of the evidence (a test log, a scan report) kept outside the database.
  evidence_sha256 text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 1000),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, proposal_id) REFERENCES app.expansion_proposals (workspace_id, id),
  FOREIGN KEY (workspace_id, recorded_by) REFERENCES app.memberships (workspace_id, user_id)
);

CREATE TABLE app.expansion_decisions (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 1000),
  -- SHA-256 of the change report the decision was taken on.
  report_sha256 text NOT NULL CHECK (report_sha256 ~ '^[0-9a-f]{64}$'),
  decided_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  -- One decision per proposal.
  UNIQUE (workspace_id, proposal_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, proposal_id) REFERENCES app.expansion_proposals (workspace_id, id),
  FOREIGN KEY (workspace_id, decided_by) REFERENCES app.memberships (workspace_id, user_id)
);

CREATE INDEX expansion_checks_proposal_idx ON app.expansion_checks (workspace_id, proposal_id, kind, created_at DESC);
CREATE INDEX expansion_proposals_status_idx ON app.expansion_proposals (workspace_id, status, created_at DESC);

CREATE TRIGGER expansion_checks_append_only BEFORE UPDATE OR DELETE ON app.expansion_checks
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();
CREATE TRIGGER expansion_decisions_append_only BEFORE UPDATE OR DELETE ON app.expansion_decisions
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();

ALTER TABLE app.expansion_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.expansion_proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE app.expansion_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.expansion_checks FORCE ROW LEVEL SECURITY;
ALTER TABLE app.expansion_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.expansion_decisions FORCE ROW LEVEL SECURITY;

CREATE POLICY expansion_proposals_rw ON app.expansion_proposals FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY expansion_checks_select ON app.expansion_checks FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY expansion_checks_insert ON app.expansion_checks FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY expansion_decisions_select ON app.expansion_decisions FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY expansion_decisions_insert ON app.expansion_decisions FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());

GRANT SELECT, INSERT ON app.expansion_proposals, app.expansion_checks, app.expansion_decisions TO app_runtime;
GRANT UPDATE (status, version, updated_at) ON app.expansion_proposals TO app_runtime;

-- migrate:down
DROP TABLE app.expansion_decisions, app.expansion_checks, app.expansion_proposals;
