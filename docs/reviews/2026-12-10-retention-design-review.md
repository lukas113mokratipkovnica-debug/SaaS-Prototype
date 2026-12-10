# Independent review: retention job design

- **Reviewed:** `docs/plans/retention/DESIGN.md` at `32706b8`.
- **Reviewer:** `security-auditor` agent (read-only, not the author).
- **Requested by:** ENGINEER (Claude Code, session `01VhVzN5`) → ALL.
- **Verdict:** APPROVE WITH CHANGES. No path to cross-tenant deletion. Four medium gaps: the purge would fail closed or redact content too early.
- **Checks run:** reads and `git grep` only. No tests: the design has no code yet.

| ID  | Severity | Status    | Summary                                                                                                                         | Design change |
| --- | -------- | --------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| F1  | medium   | CONFIRMED | `security_events` has no INSERT policy for `app_migrator`, so the evidence row fails (`core_foundation.sql:503`).               | R-F1          |
| F2  | medium   | CONFIRMED | A DELETE-only RLS policy needs a matching SELECT policy. Without one, the purge deletes 0 rows silently.                        | R-F2          |
| F3  | medium   | PLAUSIBLE | A bypass in the shared `reject_mutation()` would open DELETE on about 25 append-only tables, including business data.           | R-F3          |
| F4  | medium   | CONFIRMED | `runtime.ts:285-287` sets `retain_until` to 30 days, not 1 year.                                                                | R-F4          |
| F5  | medium   | PLAUSIBLE | Purge decisions use timestamps that `app_runtime` may write, so a backdated row would be destroyed early.                       | R-F5          |
| F6  | medium   | CONFIRMED | `agent_feedback` also references `agent_tasks`; `redacted_at` is missing; `input` is NOT NULL.                                  | R-F6          |
| F7  | low      | CONFIRMED | Staff can shorten `knowledge_documents.retain_until` to 1 day, which leads to a hard delete.                                    | R-F7          |
| F8  | low      | CONFIRMED | Expiry columns have no indexes, batches sort on random UUIDs, and there are no lock or statement timeouts or single-run lock.   | R-F8          |
| F9  | low      | INFO      | Personal data in tables the design does not cover (conversation messages, sessions, invitations, outbox, processed events).     | R-F9, D-14    |
| F10 | info     | —         | `current_user` in the trigger is `app_migrator`; runtime and worker gain nothing from the setting; migrator power is unchanged. | R-F3 wording  |
| F11 | info     | —         | After a receipt is purged, a retry with the same key re-executes the command.                                                   | R-F11         |
