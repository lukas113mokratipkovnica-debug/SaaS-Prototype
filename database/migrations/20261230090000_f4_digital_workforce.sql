-- migrate:up
-- Phase 04 (F4): digital workforce registry, agent tasks, approvals, usage ledger, knowledge.
-- Conventions follow 20261220090000_mod_operations_settings_customers.sql: tenant_id + workspace_id,
-- (workspace_id, id) keys, composite FKs, RLS enabled AND forced, per-column UPDATE grants,
-- no DELETE/TRUNCATE for app_runtime. Append-only tables use app.reject_mutation().
--
-- Three independent axes (spec §11): `tier` (capability / model class), `autonomy` (mode of work),
-- and authorization (allowed tools, always intersected with the delegating member's current role).
-- No column here grants authority by itself; the Policy Guard (intelligence/tools) decides.

-- 1. Agent profiles ------------------------------------------------------------------------------
CREATE TABLE app.agent_profiles (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  purpose text NOT NULL CHECK (length(purpose) BETWEEN 1 AND 500),
  tier smallint NOT NULL CHECK (tier BETWEEN 1 AND 5),
  autonomy text NOT NULL CHECK (autonomy IN ('read_only', 'draft', 'approved_execution', 'bounded_autonomous', 'sandbox_engineering')),
  -- Shared assistants serve any member allowed to use their tools; private ones only an allowlist.
  visibility text NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared', 'private')),
  -- Tool ids (`<module>.<verb>@<major>`). Validated against the registry by the server on write.
  allowed_tools text[] NOT NULL DEFAULT '{}' CHECK (cardinality(allowed_tools) <= 64),
  -- Routing class from the model registry (e.g. `deterministic`, `chat-small`); never a provider URL.
  route_class text NOT NULL CHECK (route_class ~ '^[a-z][a-z0-9-]{1,40}$'),
  max_steps smallint NOT NULL DEFAULT 6 CHECK (max_steps BETWEEN 1 AND 50),
  max_tool_calls smallint NOT NULL DEFAULT 3 CHECK (max_tool_calls BETWEEN 0 AND 20),
  max_tokens_per_task integer NOT NULL DEFAULT 4000 CHECK (max_tokens_per_task BETWEEN 0 AND 200000),
  daily_token_budget integer NOT NULL DEFAULT 50000 CHECK (daily_token_budget BETWEEN 0 AND 10000000),
  max_concurrency smallint NOT NULL DEFAULT 1 CHECK (max_concurrency BETWEEN 1 AND 8),
  task_timeout_ms integer NOT NULL DEFAULT 60000 CHECK (task_timeout_ms BETWEEN 1000 AND 900000),
  memory_policy text NOT NULL DEFAULT 'task_only' CHECK (memory_policy IN ('task_only', 'workspace_knowledge')),
  knowledge_audience text NOT NULL DEFAULT 'customers' CHECK (knowledge_audience IN ('customers', 'staff')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'quarantined', 'retired')),
  policy_version text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 40),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES app.memberships (workspace_id, user_id),
  -- Tier 5 never executes business writes: proposals and read-only analysis only (F7 adds the sandbox).
  CHECK (tier < 5 OR autonomy IN ('read_only', 'draft', 'sandbox_engineering')),
  -- Sandbox engineering is a Tier 5 mode only.
  CHECK (autonomy <> 'sandbox_engineering' OR tier = 5)
);
CREATE UNIQUE INDEX agent_profiles_name_idx ON app.agent_profiles (workspace_id, lower(name)) WHERE status <> 'retired';

-- Allowlist for private assistants (members who may use the assistant).
CREATE TABLE app.agent_profile_users (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  user_id uuid NOT NULL,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  PRIMARY KEY (workspace_id, profile_id, user_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, profile_id) REFERENCES app.agent_profiles (workspace_id, id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES app.memberships (workspace_id, user_id)
);

-- 2. Agent tasks ---------------------------------------------------------------------------------
CREATE TABLE app.agent_tasks (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  profile_id uuid NOT NULL,
  -- The verified member who started the task. The agent never acts with more than this member's
  -- current permissions (re-resolved at every step), which closes the confused-deputy path.
  initiator_user_id uuid NOT NULL,
  dedup_key text NOT NULL CHECK (dedup_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
  kind text NOT NULL CHECK (kind IN ('deterministic', 'conversation')),
  -- Normalized input. Customer text is data, never instructions; deleted with the task on retention.
  input jsonb NOT NULL CHECK (octet_length(input::text) <= 8192),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'awaiting_approval', 'succeeded', 'failed', 'denied', 'cancelled')),
  -- Execution ownership (F4 basic lease; F5 adds takeover across zones).
  lease_owner text NULL CHECK (lease_owner IS NULL OR length(lease_owner) <= 100),
  lease_expires_at timestamptz NULL,
  fencing_token bigint NOT NULL DEFAULT 0 CHECK (fencing_token >= 0),
  steps_used smallint NOT NULL DEFAULT 0 CHECK (steps_used >= 0),
  tool_calls_used smallint NOT NULL DEFAULT 0 CHECK (tool_calls_used >= 0),
  tokens_used integer NOT NULL DEFAULT 0 CHECK (tokens_used >= 0),
  deadline_at timestamptz NOT NULL,
  -- Checkpoint: minimal, versioned, no full model context, no secrets.
  checkpoint jsonb NULL CHECK (checkpoint IS NULL OR octet_length(checkpoint::text) <= 8192),
  checkpoint_version integer NOT NULL DEFAULT 0 CHECK (checkpoint_version >= 0),
  result jsonb NULL CHECK (result IS NULL OR octet_length(result::text) <= 8192),
  error_code text NULL CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{1,60}$'),
  correlation_id text NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 200),
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, profile_id) REFERENCES app.agent_profiles (workspace_id, id),
  FOREIGN KEY (workspace_id, initiator_user_id) REFERENCES app.memberships (workspace_id, user_id),
  UNIQUE (workspace_id, profile_id, initiator_user_id, dedup_key),
  CHECK ((lease_owner IS NULL) = (lease_expires_at IS NULL)),
  CHECK ((status IN ('succeeded', 'failed', 'denied', 'cancelled')) = (finished_at IS NOT NULL))
);
CREATE INDEX agent_tasks_profile_idx ON app.agent_tasks (workspace_id, profile_id, status, created_at DESC);
CREATE INDEX agent_tasks_initiator_idx ON app.agent_tasks (workspace_id, initiator_user_id, created_at DESC);
CREATE INDEX agent_tasks_retention_idx ON app.agent_tasks (retain_until);

-- 3. Steps: append-only trace of one task. No prompts, no customer text, no tool arguments in
--    clear: only hashes, codes, counts and references (receipt key, model id).
CREATE TABLE app.agent_task_steps (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  seq smallint NOT NULL CHECK (seq BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('route', 'model_call', 'intent', 'tool_call', 'denial', 'approval_request', 'approval_used', 'retrieval', 'result', 'error')),
  tool_id text NULL CHECK (tool_id IS NULL OR length(tool_id) <= 80),
  args_hash text NULL CHECK (args_hash IS NULL OR args_hash ~ '^[0-9a-f]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('ok', 'denied', 'invalid', 'failed', 'pending', 'replayed')),
  reason text NULL CHECK (reason IS NULL OR reason ~ '^[a-z][a-z0-9_]{1,60}$'),
  model_id text NULL CHECK (model_id IS NULL OR length(model_id) <= 120),
  tokens_in integer NULL CHECK (tokens_in IS NULL OR tokens_in >= 0),
  tokens_out integer NULL CHECK (tokens_out IS NULL OR tokens_out >= 0),
  latency_ms integer NULL CHECK (latency_ms IS NULL OR latency_ms >= 0),
  receipt_key text NULL CHECK (receipt_key IS NULL OR length(receipt_key) <= 128),
  fencing_token bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, task_id, seq),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.agent_tasks (workspace_id, id)
);
CREATE INDEX agent_task_steps_denials_idx ON app.agent_task_steps (workspace_id, created_at DESC) WHERE outcome IN ('denied', 'invalid');
CREATE TRIGGER agent_task_steps_append_only BEFORE UPDATE OR DELETE ON app.agent_task_steps
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 4. Approvals: bound to the hash of one concrete action, an approver, an expiry; single use.
CREATE TABLE app.agent_approvals (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  tool_id text NOT NULL CHECK (length(tool_id) BETWEEN 1 AND 80),
  action_hash text NOT NULL CHECK (action_hash ~ '^[0-9a-f]{64}$'),
  -- The proposed arguments, shown to the approver. Validated again at execution.
  arguments jsonb NOT NULL CHECK (octet_length(arguments::text) <= 4096),
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'consumed', 'expired')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  decided_by uuid NULL,
  decided_at timestamptz NULL,
  consumed_at timestamptz NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.agent_tasks (workspace_id, id),
  FOREIGN KEY (workspace_id, decided_by) REFERENCES app.memberships (workspace_id, user_id),
  CHECK (expires_at > requested_at),
  CHECK ((status IN ('approved', 'rejected', 'consumed')) = (decided_by IS NOT NULL)),
  CHECK ((status = 'consumed') = (consumed_at IS NOT NULL))
);
CREATE UNIQUE INDEX agent_approvals_one_open_idx ON app.agent_approvals (workspace_id, task_id, action_hash)
  WHERE status IN ('pending', 'approved');

-- 5. Usage ledger: append-only. `measured` = provider-reported counts; false = labelled estimate.
CREATE TABLE app.ai_usage_ledger (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  task_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 60),
  model_id text NOT NULL CHECK (length(model_id) BETWEEN 1 AND 120),
  tokens_in integer NOT NULL CHECK (tokens_in >= 0),
  tokens_out integer NOT NULL CHECK (tokens_out >= 0),
  measured boolean NOT NULL,
  cost_micro_eur bigint NOT NULL DEFAULT 0 CHECK (cost_micro_eur >= 0),
  latency_ms integer NOT NULL CHECK (latency_ms >= 0),
  outcome text NOT NULL CHECK (outcome IN ('ok', 'timeout', 'error', 'circuit_open', 'invalid_output')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.agent_tasks (workspace_id, id),
  FOREIGN KEY (workspace_id, profile_id) REFERENCES app.agent_profiles (workspace_id, id)
);
CREATE INDEX ai_usage_ledger_daily_idx ON app.ai_usage_ledger (workspace_id, profile_id, occurred_at);
CREATE TRIGGER ai_usage_ledger_append_only BEFORE UPDATE OR DELETE ON app.ai_usage_ledger
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 6. Approved business knowledge with provenance and audience ACL. Retrieval filters by workspace
--    (RLS) and by audience and status (query) BEFORE ranking. `simple` text search configuration:
--    PostgreSQL ships no Croatian or Slovenian dictionary; no vector store until it is needed.
CREATE TABLE app.knowledge_documents (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  locale text NOT NULL CHECK (locale IN ('hr', 'sl', 'en')),
  audience text NOT NULL CHECK (audience IN ('customers', 'staff')),
  status text NOT NULL CHECK (status IN ('draft', 'approved', 'retired')),
  source_ref text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 300),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  retain_until timestamptz NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || body)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES app.memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, approved_by) REFERENCES app.memberships (workspace_id, user_id),
  CHECK ((status = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL) OR status = 'retired')
);
CREATE INDEX knowledge_documents_search_idx ON app.knowledge_documents USING gin (search);
CREATE INDEX knowledge_documents_scope_idx ON app.knowledge_documents (workspace_id, status, audience);

-- 7. Feedback (prepares F6 learning; never used for automatic training).
CREATE TABLE app.agent_feedback (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  user_id uuid NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('helpful', 'unhelpful', 'wrong_action', 'unsafe')),
  -- Legal basis for later evaluation use; NULL means "not for evaluation".
  eval_consent text NULL CHECK (eval_consent IS NULL OR eval_consent IN ('legitimate_interest_redacted', 'explicit_consent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, task_id, user_id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.agent_tasks (workspace_id, id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES app.memberships (workspace_id, user_id)
);

-- 8. Row-level security --------------------------------------------------------------------------
ALTER TABLE app.agent_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.agent_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE app.agent_profile_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.agent_profile_users FORCE ROW LEVEL SECURITY;
ALTER TABLE app.agent_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.agent_tasks FORCE ROW LEVEL SECURITY;
ALTER TABLE app.agent_task_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.agent_task_steps FORCE ROW LEVEL SECURITY;
ALTER TABLE app.agent_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.agent_approvals FORCE ROW LEVEL SECURITY;
ALTER TABLE app.ai_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ai_usage_ledger FORCE ROW LEVEL SECURITY;
ALTER TABLE app.knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.knowledge_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE app.agent_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.agent_feedback FORCE ROW LEVEL SECURITY;

CREATE POLICY agent_profiles_rw ON app.agent_profiles FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY agent_profile_users_rw ON app.agent_profile_users FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY agent_tasks_rw ON app.agent_tasks FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY agent_task_steps_select ON app.agent_task_steps FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY agent_task_steps_insert ON app.agent_task_steps FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY agent_approvals_rw ON app.agent_approvals FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY ai_usage_ledger_select ON app.ai_usage_ledger FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY ai_usage_ledger_insert ON app.ai_usage_ledger FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY knowledge_documents_rw ON app.knowledge_documents FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY agent_feedback_rw ON app.agent_feedback FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id()
    AND user_id = app.current_user_id());

GRANT SELECT, INSERT ON app.agent_profiles TO app_runtime;
GRANT UPDATE (name, purpose, autonomy, visibility, allowed_tools, route_class, max_steps, max_tool_calls,
  max_tokens_per_task, daily_token_budget, max_concurrency, task_timeout_ms, memory_policy, knowledge_audience,
  status, policy_version, updated_at, version) ON app.agent_profiles TO app_runtime;
GRANT SELECT, INSERT ON app.agent_profile_users TO app_runtime;
GRANT UPDATE (revoked_at) ON app.agent_profile_users TO app_runtime;
GRANT SELECT, INSERT ON app.agent_tasks TO app_runtime;
GRANT UPDATE (status, lease_owner, lease_expires_at, fencing_token, steps_used, tool_calls_used, tokens_used,
  checkpoint, checkpoint_version, result, error_code, updated_at, finished_at, version) ON app.agent_tasks TO app_runtime;
GRANT SELECT, INSERT ON app.agent_task_steps TO app_runtime;
GRANT SELECT, INSERT ON app.agent_approvals TO app_runtime;
GRANT UPDATE (status, decided_by, decided_at, consumed_at, version) ON app.agent_approvals TO app_runtime;
GRANT SELECT, INSERT ON app.ai_usage_ledger TO app_runtime;
GRANT SELECT, INSERT ON app.knowledge_documents TO app_runtime;
GRANT UPDATE (title, body, locale, audience, status, source_ref, content_sha256, approved_by, approved_at,
  retain_until, updated_at, version) ON app.knowledge_documents TO app_runtime;
GRANT SELECT, INSERT ON app.agent_feedback TO app_runtime;

-- migrate:down
-- Development only. Destructive; dbmate rollback is not exposed by scripts/dbmate.mjs.
DROP TABLE app.agent_feedback, app.knowledge_documents, app.ai_usage_ledger, app.agent_approvals,
  app.agent_task_steps, app.agent_tasks, app.agent_profile_users, app.agent_profiles;
