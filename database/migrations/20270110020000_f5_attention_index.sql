-- migrate:up
-- Phase 05 (F5): the SLA report (supervisor ticks and metrics scrapes) counts dead-letter and
-- unknown-outcome tasks. Without an index on them every report scanned the whole task history,
-- finished rows included. With this partial index, the due index and the running index, each arm
-- of the report's filter has its own small index, so the cost follows the open work, not history.
-- Platform level; no tenant data, no grant change.

CREATE INDEX durable_tasks_attention_idx ON app.durable_tasks (status)
  WHERE status IN ('dead', 'unknown_outcome');

-- migrate:down
DROP INDEX app.durable_tasks_attention_idx;
