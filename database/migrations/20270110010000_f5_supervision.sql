-- migrate:up
-- Phase 05 (F5): supervision. Workers report their measured resource pressure with each
-- heartbeat (Machine Load Supervisor); the supervisor appends capacity samples for the
-- forecasting interface (F6/F8). Platform level, app_worker only; no tenant data.

ALTER TABLE app.worker_nodes
  ADD COLUMN resource_pressure numeric(4, 3) NULL CHECK (resource_pressure IS NULL OR resource_pressure BETWEEN 0 AND 1),
  ADD COLUMN pressure_at timestamptz NULL;
GRANT UPDATE (resource_pressure, pressure_at) ON app.worker_nodes TO app_worker;

-- Recovery validation (Health & Rehabilitation): a worker in therapy cannot claim tasks, so it
-- proves itself with deterministic probes (database round trip, event loop). The supervisor scores
-- a worker in therapy from its probes; a worker that runs tasks is scored from its task outcomes.
CREATE TABLE app.worker_probes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  worker_id text NOT NULL REFERENCES app.worker_nodes (id),
  ok boolean NOT NULL,
  latency_ms integer NOT NULL CHECK (latency_ms >= 0),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX worker_probes_worker_idx ON app.worker_probes (worker_id, at);
CREATE TRIGGER worker_probes_append_only BEFORE UPDATE OR DELETE ON app.worker_probes
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
ALTER TABLE app.worker_probes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.worker_probes FORCE ROW LEVEL SECURITY;
CREATE POLICY worker_probes_worker ON app.worker_probes FOR ALL TO app_worker USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON app.worker_probes TO app_worker;

-- Task outcomes per worker (signal collection reads transitions by actor and time).
CREATE INDEX durable_task_transitions_actor_idx ON app.durable_task_transitions (actor, at);

-- Time series for forecasting. One row per metric and scope per supervisor tick. `measured` is
-- false when the value could not be measured; then `value` is NULL (never a guessed number).
CREATE TABLE app.capacity_samples (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sampled_at timestamptz NOT NULL DEFAULT now(),
  metric text NOT NULL CHECK (metric ~ '^[a-z][a-z0-9_]{1,60}$'),
  -- `platform`, `zone:<zone>` or `kind:<task kind>`; never a workspace or tenant id.
  scope text NOT NULL CHECK (scope ~ '^(platform|zone:[a-z0-9][a-z0-9_-]{0,31}|kind:[a-z][a-z0-9_.]{0,99})$'),
  value double precision NULL CHECK (value IS NULL OR value >= 0),
  unit text NOT NULL CHECK (unit IN ('count', 'seconds', 'ratio')),
  measured boolean NOT NULL,
  CHECK (measured = (value IS NOT NULL))
);
CREATE INDEX capacity_samples_metric_idx ON app.capacity_samples (metric, scope, sampled_at);
CREATE TRIGGER capacity_samples_append_only BEFORE UPDATE OR DELETE ON app.capacity_samples
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER capacity_samples_no_truncate BEFORE TRUNCATE ON app.capacity_samples
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();
ALTER TABLE app.capacity_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.capacity_samples FORCE ROW LEVEL SECURITY;
CREATE POLICY capacity_samples_worker ON app.capacity_samples FOR ALL TO app_worker USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON app.capacity_samples TO app_worker;

-- migrate:down
DROP TABLE app.capacity_samples, app.worker_probes;
DROP INDEX app.durable_task_transitions_actor_idx;
ALTER TABLE app.worker_nodes DROP COLUMN pressure_at, DROP COLUMN resource_pressure;
