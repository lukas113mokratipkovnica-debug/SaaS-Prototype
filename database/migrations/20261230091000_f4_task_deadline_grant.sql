-- migrate:up
-- Phase 04 (F4): taking execution ownership resets the task deadline (runtime.acquireLease), which
-- 20261230090000 did not grant. Additive; the applied migration is not edited.
GRANT UPDATE (deadline_at) ON app.agent_tasks TO app_runtime;

-- migrate:down
-- Development only.
REVOKE UPDATE (deadline_at) ON app.agent_tasks FROM app_runtime;
