-- migrate:up
-- AI message log (FI-0067, FI-0068): the full text of every message an assistant sends to a model
-- and every answer it gets back, per workspace. Retention: 2 years (`retain_until`). Readable only
-- by workspace owners and managers (enforced in core code; RLS scopes rows to the workspace).
-- Append-only: rows are never deleted by the runtime and change only once, to redact the text for
-- an erasure request.

CREATE TABLE app.ai_message_log (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 10000),
  role text NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
  -- The model that produced an `assistant` row; NULL for the messages sent to it.
  model_id text NULL CHECK (model_id IS NULL OR length(model_id) BETWEEN 1 AND 120),
  content text NOT NULL CHECK (length(content) <= 65536),
  truncated boolean NOT NULL DEFAULT false,
  redacted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retain_until timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, task_id, seq),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.agent_tasks (workspace_id, id),
  FOREIGN KEY (workspace_id, profile_id) REFERENCES app.agent_profiles (workspace_id, id),
  CHECK (retain_until > created_at),
  CHECK (redacted_at IS NULL OR content = '')
);
CREATE INDEX ai_message_log_recent_idx ON app.ai_message_log (workspace_id, created_at DESC, id);
CREATE INDEX ai_message_log_retention_idx ON app.ai_message_log (retain_until);

-- Only redaction may change a row: content to '' and redacted_at set once; nothing else moves.
CREATE FUNCTION app.ai_message_log_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.redacted_at IS NULL AND NEW.redacted_at IS NOT NULL AND NEW.content = ''
     AND NEW.tenant_id = OLD.tenant_id AND NEW.workspace_id = OLD.workspace_id AND NEW.id = OLD.id
     AND NEW.task_id = OLD.task_id AND NEW.profile_id = OLD.profile_id AND NEW.seq = OLD.seq
     AND NEW.role = OLD.role AND NEW.model_id IS NOT DISTINCT FROM OLD.model_id
     AND NEW.truncated = OLD.truncated AND NEW.created_at = OLD.created_at
     AND NEW.retain_until = OLD.retain_until THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'table ai_message_log is append-only: % is allowed only as a one-time redaction', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
REVOKE ALL ON FUNCTION app.ai_message_log_guard() FROM PUBLIC;
CREATE TRIGGER ai_message_log_guard BEFORE UPDATE OR DELETE ON app.ai_message_log
  FOR EACH ROW EXECUTE FUNCTION app.ai_message_log_guard();

ALTER TABLE app.ai_message_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ai_message_log FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_message_log_select ON app.ai_message_log FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY ai_message_log_insert ON app.ai_message_log FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY ai_message_log_redact ON app.ai_message_log FOR UPDATE TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());

GRANT SELECT, INSERT ON app.ai_message_log TO app_runtime;
GRANT UPDATE (content, redacted_at) ON app.ai_message_log TO app_runtime;

-- migrate:down
DROP TABLE app.ai_message_log;
DROP FUNCTION app.ai_message_log_guard();
