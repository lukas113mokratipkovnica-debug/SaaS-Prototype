-- migrate:up
-- F6 validated feedback (TASK-0030): a workspace consent decision for learning use, and feedback
-- records that are redacted by the server before storage. Both tables are append-only for every
-- role (the trigger from the evaluation registry): the current consent is the newest row, a
-- withdrawal is a new row, and no stored record can be edited afterwards. Forced RLS on both.

CREATE TABLE app.learning_consents (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  allowed boolean NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES app.memberships (workspace_id, user_id)
);

CREATE TABLE app.feedback_records (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  subject_ref text NOT NULL CHECK (length(subject_ref) BETWEEN 1 AND 120),
  rating smallint NOT NULL CHECK (rating IN (-1, 0, 1)),
  -- Redacted by the server before the insert; the raw text is never stored.
  comment_redacted text NULL CHECK (comment_redacted IS NULL OR length(comment_redacted) <= 1000),
  redactions integer NOT NULL CHECK (redactions BETWEEN 0 AND 1000),
  redaction_version smallint NOT NULL CHECK (redaction_version >= 1),
  -- The consent decision in force when the record was submitted.
  consent_id uuid NULL,
  eval_eligible boolean NOT NULL,
  submitted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, consent_id) REFERENCES app.learning_consents (workspace_id, id),
  FOREIGN KEY (workspace_id, submitted_by) REFERENCES app.memberships (workspace_id, user_id),
  -- Eligible only with a consent decision recorded.
  CHECK (NOT eval_eligible OR consent_id IS NOT NULL)
);

CREATE INDEX learning_consents_latest_idx ON app.learning_consents (workspace_id, created_at DESC);
CREATE INDEX feedback_records_eligible_idx ON app.feedback_records (workspace_id, created_at DESC) WHERE eval_eligible;

CREATE TRIGGER learning_consents_append_only BEFORE UPDATE OR DELETE ON app.learning_consents
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();
CREATE TRIGGER feedback_records_append_only BEFORE UPDATE OR DELETE ON app.feedback_records
  FOR EACH ROW EXECUTE FUNCTION app.eval_append_only();

ALTER TABLE app.learning_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.learning_consents FORCE ROW LEVEL SECURITY;
ALTER TABLE app.feedback_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.feedback_records FORCE ROW LEVEL SECURITY;

CREATE POLICY learning_consents_select ON app.learning_consents FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY learning_consents_insert ON app.learning_consents FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY feedback_records_select ON app.feedback_records FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY feedback_records_insert ON app.feedback_records FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());

GRANT SELECT, INSERT ON app.learning_consents, app.feedback_records TO app_runtime;

-- migrate:down
DROP TABLE app.feedback_records, app.learning_consents;
