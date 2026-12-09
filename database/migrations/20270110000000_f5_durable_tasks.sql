-- migrate:up
-- Phase 05 (F5): durable tasks, lease + fencing, step receipts, checkpoints, worker health,
-- incidents. Source package: docs/coordination/source-research/F05 (F05-SR-01). Patterns adapted
-- from pg-boss (MIT): attempt fence, lost-heartbeat sweep and backoff with jitter on database time.
--
-- Roles:
--   app_runtime  enqueues and cancels tasks in its workspace, and runs fenced business effects
--                (step receipts, checkpoints) in the task's workspace context.
--   app_worker   claims, heartbeats, completes and sweeps tasks across workspaces (like the outbox
--                publisher, ADR-0016); per-column grants keep it to lifecycle state. It owns the
--                platform-level worker health and incident tables.
-- Every time decision uses now() (database time), never a client clock.

-- 1. Durable tasks -------------------------------------------------------------------------------
CREATE TABLE app.durable_tasks (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' AND length(kind) <= 100),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'retry_wait', 'succeeded', 'failed', 'cancelled', 'unknown_outcome', 'dead')),
  -- low-risk tasks may run on degraded workers; high-risk ones only on healthy workers.
  risk text NOT NULL DEFAULT 'high' CHECK (risk IN ('low', 'high')),
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN -100 AND 100),
  -- IDs and parameters only: no secrets, no business payload copies.
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 8192),
  correlation_id text NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 128),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
  policy_version text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 32),
  created_by uuid NULL,
  -- Retry budget: bounded, never infinite.
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 25),
  retry_base_ms integer NOT NULL DEFAULT 1000 CHECK (retry_base_ms BETWEEN 100 AND 3600000),
  retry_max_ms integer NOT NULL DEFAULT 300000 CHECK (retry_max_ms BETWEEN 100 AND 86400000),
  deadline_at timestamptz NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  -- Lease: one holder, monotonic fencing token (incremented on every grant and every revocation).
  lease_owner text NULL CHECK (lease_owner IS NULL OR lease_owner ~ '^[a-z0-9][a-z0-9_.:-]{0,99}$'),
  lease_expires_at timestamptz NULL,
  fencing_token bigint NOT NULL DEFAULT 0 CHECK (fencing_token >= 0),
  heartbeat_seconds integer NOT NULL DEFAULT 10 CHECK (heartbeat_seconds BETWEEN 1 AND 3600),
  heartbeat_at timestamptz NULL,
  progress jsonb NULL CHECK (progress IS NULL OR pg_column_size(progress) <= 2048),
  cancel_requested_at timestamptz NULL,
  last_error text NULL CHECK (last_error IS NULL OR length(last_error) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (id),
  UNIQUE (workspace_id, kind, idempotency_key),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  CHECK ((lease_owner IS NULL) = (lease_expires_at IS NULL)),
  CHECK (status <> 'running' OR lease_owner IS NOT NULL),
  CHECK (retry_max_ms >= retry_base_ms)
);
CREATE INDEX durable_tasks_due_idx ON app.durable_tasks (priority DESC, available_at, id)
  WHERE status IN ('queued', 'retry_wait');
CREATE INDEX durable_tasks_running_idx ON app.durable_tasks (lease_expires_at) WHERE status = 'running';
CREATE INDEX durable_tasks_owner_idx ON app.durable_tasks (lease_owner) WHERE lease_owner IS NOT NULL;

-- 2. Transition log (append-only) ----------------------------------------------------------------
CREATE TABLE app.durable_task_transitions (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  task_id uuid NOT NULL,
  from_status text NULL,
  to_status text NOT NULL,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 100),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  attempt integer NOT NULL,
  fencing_token bigint NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.durable_tasks (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id)
);
CREATE INDEX durable_task_transitions_task_idx ON app.durable_task_transitions (workspace_id, task_id, id);
CREATE TRIGGER durable_task_transitions_append_only BEFORE UPDATE OR DELETE ON app.durable_task_transitions
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER durable_task_transitions_no_truncate BEFORE TRUNCATE ON app.durable_task_transitions
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- 3. Step receipts: one row per completed (or started external) step; the dedup key for retries --
CREATE TABLE app.durable_task_steps (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  step_key text NOT NULL CHECK (step_key ~ '^[a-z0-9][a-z0-9_.:-]{0,99}$'),
  -- local: business write committed with the receipt. external: intent recorded before the call.
  kind text NOT NULL CHECK (kind IN ('local', 'external')),
  state text NOT NULL CHECK (state IN ('done', 'started', 'confirmed', 'failed')),
  result jsonb NULL CHECK (result IS NULL OR pg_column_size(result) <= 4096),
  attempt integer NOT NULL,
  fencing_token bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, task_id, step_key),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.durable_tasks (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id),
  CHECK ((kind = 'local' AND state = 'done') OR (kind = 'external' AND state IN ('started', 'confirmed', 'failed')))
);

-- 4. Checkpoints: versioned, minimal, integrity-checked ------------------------------------------
CREATE TABLE app.durable_task_checkpoints (
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  schema_version integer NOT NULL CHECK (schema_version > 0),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object' AND pg_column_size(state) <= 16384),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  attempt integer NOT NULL,
  fencing_token bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, task_id, version),
  FOREIGN KEY (workspace_id, task_id) REFERENCES app.durable_tasks (workspace_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces (tenant_id, id)
);
CREATE TRIGGER durable_task_checkpoints_append_only BEFORE UPDATE OR DELETE ON app.durable_task_checkpoints
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 5. Worker health (platform level, worker role only) --------------------------------------------
CREATE TABLE app.worker_nodes (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_.:-]{0,99}$'),
  zone text NOT NULL CHECK (zone ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  -- New workers start in probation (in_therapy): unknown health is never healthy.
  state text NOT NULL DEFAULT 'in_therapy' CHECK (state IN ('healthy', 'degraded', 'in_therapy', 'quarantined', 'dead')),
  health_score numeric(4, 3) NULL CHECK (health_score IS NULL OR health_score BETWEEN 0 AND 1),
  -- Consecutive evaluations below / above the thresholds (hysteresis).
  low_streak integer NOT NULL DEFAULT 0 CHECK (low_streak >= 0),
  high_streak integer NOT NULL DEFAULT 0 CHECK (high_streak >= 0),
  missed_sweeps integer NOT NULL DEFAULT 0 CHECK (missed_sweeps >= 0),
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  state_changed_at timestamptz NOT NULL DEFAULT now(),
  cooldown_until timestamptz NULL,
  recoveries_in_window integer NOT NULL DEFAULT 0 CHECK (recoveries_in_window >= 0),
  recovery_window_start timestamptz NULL,
  quarantined_by text NULL CHECK (quarantined_by IS NULL OR length(quarantined_by) <= 100),
  reason text NULL CHECK (reason IS NULL OR length(reason) <= 200),
  registered_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'quarantined') = (quarantined_by IS NOT NULL))
);

CREATE TABLE app.worker_health_transitions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  worker_id text NOT NULL REFERENCES app.worker_nodes (id),
  from_state text NOT NULL,
  to_state text NOT NULL,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 100),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  health_score numeric(4, 3) NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER worker_health_transitions_append_only BEFORE UPDATE OR DELETE ON app.worker_health_transitions
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- 6. Incidents (platform level, worker role only) ------------------------------------------------
CREATE TABLE app.incidents (
  id uuid PRIMARY KEY,
  -- Dedup key: Alertmanager groupKey/fingerprint, or `<source>:<subject>:<kind>` for internal signals.
  dedup_key text NOT NULL CHECK (length(dedup_key) BETWEEN 1 AND 300),
  source text NOT NULL CHECK (source IN ('alertmanager', 'supervisor')),
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  -- Labels only (no free-form payload); size bounded.
  labels jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(labels) = 'object' AND pg_column_size(labels) <= 4096),
  occurrences integer NOT NULL DEFAULT 1 CHECK (occurrences > 0),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz NULL,
  CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);
-- At most one open incident per dedup key.
CREATE UNIQUE INDEX incidents_open_dedup_idx ON app.incidents (dedup_key) WHERE status = 'open';

-- 7. RLS ----------------------------------------------------------------------------------------
ALTER TABLE app.durable_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.durable_tasks FORCE ROW LEVEL SECURITY;
ALTER TABLE app.durable_task_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.durable_task_transitions FORCE ROW LEVEL SECURITY;
ALTER TABLE app.durable_task_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.durable_task_steps FORCE ROW LEVEL SECURITY;
ALTER TABLE app.durable_task_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.durable_task_checkpoints FORCE ROW LEVEL SECURITY;
ALTER TABLE app.worker_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.worker_nodes FORCE ROW LEVEL SECURITY;
ALTER TABLE app.worker_health_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.worker_health_transitions FORCE ROW LEVEL SECURITY;
ALTER TABLE app.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.incidents FORCE ROW LEVEL SECURITY;

CREATE POLICY durable_tasks_runtime ON app.durable_tasks FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
-- The scheduler works across workspaces by design; column grants keep it to lifecycle state.
CREATE POLICY durable_tasks_worker ON app.durable_tasks FOR ALL TO app_worker USING (true) WITH CHECK (true);

CREATE POLICY durable_task_transitions_runtime_select ON app.durable_task_transitions FOR SELECT TO app_runtime
  USING (workspace_id = app.current_workspace_id());
CREATE POLICY durable_task_transitions_runtime_insert ON app.durable_task_transitions FOR INSERT TO app_runtime
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY durable_task_transitions_worker ON app.durable_task_transitions FOR ALL TO app_worker
  USING (true) WITH CHECK (true);

CREATE POLICY durable_task_steps_runtime ON app.durable_task_steps FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());
CREATE POLICY durable_task_steps_worker ON app.durable_task_steps FOR SELECT TO app_worker USING (true);

CREATE POLICY durable_task_checkpoints_runtime ON app.durable_task_checkpoints FOR ALL TO app_runtime
  USING (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id())
  WITH CHECK (workspace_id = app.current_workspace_id() AND tenant_id = app.current_tenant_id());

CREATE POLICY worker_nodes_worker ON app.worker_nodes FOR ALL TO app_worker USING (true) WITH CHECK (true);
CREATE POLICY worker_health_transitions_worker ON app.worker_health_transitions FOR ALL TO app_worker
  USING (true) WITH CHECK (true);
CREATE POLICY incidents_worker ON app.incidents FOR ALL TO app_worker USING (true) WITH CHECK (true);

-- 8. Grants (no DELETE, no TRUNCATE for either role) ---------------------------------------------
GRANT SELECT, INSERT ON app.durable_tasks TO app_runtime;
-- cancel_requested_at is the only column the API changes; the UPDATE grant also allows the
-- SELECT ... FOR UPDATE that fences a business effect.
GRANT UPDATE (cancel_requested_at, updated_at) ON app.durable_tasks TO app_runtime;
GRANT SELECT ON app.durable_tasks TO app_worker;
GRANT UPDATE (status, attempt, max_attempts, available_at, lease_owner, lease_expires_at, fencing_token,
  heartbeat_at, progress, last_error, updated_at, finished_at)
  ON app.durable_tasks TO app_worker;
GRANT SELECT, INSERT ON app.durable_task_transitions TO app_runtime, app_worker;
GRANT SELECT, INSERT ON app.durable_task_steps TO app_runtime;
GRANT UPDATE (state, result, attempt, fencing_token, updated_at) ON app.durable_task_steps TO app_runtime;
GRANT SELECT ON app.durable_task_steps TO app_worker;
GRANT SELECT, INSERT ON app.durable_task_checkpoints TO app_runtime;
GRANT SELECT, INSERT ON app.worker_nodes TO app_worker;
GRANT UPDATE (zone, state, health_score, low_streak, high_streak, missed_sweeps, heartbeat_at, state_changed_at,
  cooldown_until, recoveries_in_window, recovery_window_start, quarantined_by, reason)
  ON app.worker_nodes TO app_worker;
GRANT SELECT, INSERT ON app.worker_health_transitions TO app_worker;
GRANT SELECT, INSERT ON app.incidents TO app_worker;
GRANT UPDATE (severity, status, title, labels, occurrences, last_seen_at, resolved_at) ON app.incidents TO app_worker;

COMMENT ON TABLE app.durable_tasks IS 'F5 durable task: state machine, retry budget, lease with fencing token.';
COMMENT ON TABLE app.durable_task_steps IS 'F5 step receipts: a retried attempt skips done steps; a started external step without confirmation is an unknown outcome.';

-- migrate:down
DROP TABLE app.incidents, app.worker_health_transitions, app.worker_nodes, app.durable_task_checkpoints,
  app.durable_task_steps, app.durable_task_transitions, app.durable_tasks;
