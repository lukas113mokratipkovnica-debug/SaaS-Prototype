# ADR-0050 — F5 durable execution on PostgreSQL, not Temporal or pg-boss (Accepted for review)

- **Date:** 2026-12-09
- **Status:** Proposed by ENGINEER (F5 thread); Founder approval pending.
- **Context:** F5 needs durable tasks with retry budgets, leases with fencing tokens, checkpoints, dead letter and replay, all under forced RLS and the role model (ADR-0004, ADR-0013). ADR-0002 keeps PostgreSQL + outbox as the authority until a measured need for Temporal. The RESEARCHER package F05-SR-01 offered Temporal samples, pg-boss and others.
- **Options:**
  1. Temporal: a second authority for workflow state, a multi-service cluster, and the ADR-0002 "revisit when" condition is not met.
  2. pg-boss as a package: its job tables are global (no `workspace_id`, no RLS) and it would be a second scheduler beside `core/events`.
  3. In-house tables in PostgreSQL, copying the proven pg-boss patterns (attempt fence, lost-heartbeat sweep, backoff with jitter on database time).
- **Decision:** option 3, package `@saas/durable-tasks` (`core/durable-tasks`) and migration `20270110000000_f5_durable_tasks.sql`. No new runtime dependency.
- **Consequences:** we own and test the scheduler code (32 integration tests, 31 unit tests at introduction). Claims are serialized by one advisory lock: exact per-workspace limits, but a throughput ceiling to measure before F8. Revisit Temporal under the ADR-0002 conditions.
