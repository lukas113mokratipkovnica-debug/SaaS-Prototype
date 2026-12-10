# Retention job: design

Status: DRAFT for review. TODO.md item 1.8 (F1 S8, F4 F-11, F1 item I6). Periods approved by the Founder in FI-0054.
Author: ENGINEER (Claude Code, session `01VhVzN5`). This is security-critical (it deletes data), so a reviewer other than the author must approve it before it is built.

## 1. Approved periods

| Data                                    | Table(s)                                            | Period                                      | Action                                                                   |
| --------------------------------------- | --------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------ |
| Idempotency receipts                    | `app.action_receipts`                               | 30 days                                     | delete                                                                   |
| Assistant task content and steps        | `app.agent_tasks` (content), `app.agent_task_steps` | 1 year                                      | redact task, delete steps                                                |
| Approvals                               | `app.agent_approvals`                               | 2 years                                     | delete                                                                   |
| Audit logs                              | `app.audit_events`, `app.security_events`           | 2 years                                     | delete                                                                   |
| AI usage linked to billing              | `app.ai_usage_ledger`                               | 11 years (legal confirmation pending, OD-8) | delete after period                                                      |
| Knowledge documents with `retain_until` | `app.knowledge_documents`                           | their own `retain_until`                    | delete                                                                   |
| Everything else in a workspace          | all workspace tables                                | until the workspace is deleted              | out of scope here (workspace deletion is a separate, approved operation) |

## 2. Findings in the current schema

1. **Receipts expire after 7 days, not 30.** `core/execution/src/index.ts:12` sets `RECEIPT_TTL_HOURS = 24 * 7`. Change it to 30 days. Rows already written keep their stored `expires_at`; no rewrite.
2. **Periods conflict through foreign keys.** `agent_task_steps`, `agent_approvals` and `ai_usage_ledger` reference `agent_tasks (workspace_id, id)`. If tasks were deleted after 1 year, approvals (2 years) and ledger rows (11 years) would block it. And `ai_usage_ledger` is append-only, so `ON DELETE SET NULL` is not possible either.
   **Decision proposed:** at 1 year, the task is _redacted_, not deleted. Its content columns (input, result, error text, any personal data) are cleared and `redacted_at` is set. The empty shell row stays as long as anything still references it. The shell is deleted once no approval and no ledger row references it.
3. **Append-only tables reject every delete.** `app.reject_mutation()` raises on any `DELETE`. Retention must be able to delete expired rows, and nothing else may.

## 3. Mechanism

- **One purge function per table**, in SQL. Each is `SECURITY DEFINER`, owned by `app_migrator`, with `SET search_path = pg_catalog`. Signature: `app.purge_<table>(batch integer) RETURNS integer`. It deletes at most `batch` rows whose period has passed, in primary-key order, and returns the count.
  - The cutoff is computed inside the function from `now()` and the approved interval. Callers cannot pass a date, a table name or a filter.
  - `batch` is clamped to 1..5000.
- **Only expired rows can be touched, also under FORCE RLS.** `app_migrator` is subject to forced RLS. Each purgeable table gets one extra policy, `FOR DELETE TO app_migrator USING (<expiry predicate>)`. A bug in a function can therefore never delete a live row. There is no `FOR SELECT` widening beyond what the delete needs.
- **The append-only bypass is narrow.** `app.reject_mutation()` changes to allow exactly one case: `TG_OP = 'DELETE'` AND `current_user = 'app_migrator'` AND the transaction-local setting `app.retention_purge = 'on'`. Only the purge functions set it (`set_config(..., true)`). `UPDATE` stays forbidden for everyone. `app_runtime` and `app_worker` have no `DELETE` grant, so they cannot reach the trigger at all.
- **Who calls it.** `app_worker` gets `EXECUTE` on the purge functions only. It gets no `DELETE` grant on any table, and `app_runtime` gets nothing.
- **Worker job.** A daily job runs in `apps/worker` (or as an F5 durable task, once that is reviewed). For each table, it calls the purge function in a loop until it returns less than the batch size. Each call is its own short transaction, so there are no long locks and no lock on hot rows. On any error it stops for that table, logs, and continues with the next table. Rerunning is safe, because a delete is idempotent.
- **Evidence.** Each purge call writes one `security_events` row in the same transaction: the table name, the count and the cutoff. No row contents and no personal data. These rows fall under the 2-year audit period themselves.
- **Order.** steps → approvals → task redaction → task shells → ledger → receipts → knowledge → audit/security events.

## 4. Tests (integration, real PostgreSQL)

Positive:

- expired rows of each table are removed;
- unexpired rows stay;
- the batch limit is respected;
- one `security_events` row per call, with the right count;
- redaction clears the content columns and keeps the shell while the shell is referenced;
- the shell is deleted once it is unreferenced.

Negative:

- `app_runtime` cannot execute any purge function;
- `app_worker` cannot `DELETE` from any table directly;
- `UPDATE` on an append-only table still fails for every role;
- `DELETE` by `app_migrator` without the purge setting still fails;
- a purge function cannot delete a live row, even when the trigger bypass is on (the RLS policy blocks it);
- workspace A's live rows are untouched while workspace B's expired rows are purged;
- `batch` outside 1..5000 is clamped.

Unit: the receipt TTL constant is 30 days.

## 5. Not in scope

- Workspace and tenant deletion: a separate, approved, destructive operation.
- Backups: their retention follows the hosting decision (OD-2/OD-7).
- Legal confirmation of the 11-year ledger period (OD-8).

## 6. Delivery

One additive migration (policies, functions, the trigger change, grants), the TTL change, the worker job, and the tests. Then an independent `security-auditor` review before the task is marked done.

## 7. Changes after the independent review (2026-12-10, `docs/reviews/2026-12-10-retention-design-review.md`)

Verdict: APPROVE WITH CHANGES. These changes replace the parts of sections 2–4 that conflict with them.

- **R-F1 (evidence row):** add `FOR INSERT TO app_migrator WITH CHECK (event_type = 'retention.purge' AND user_id IS NULL)` on `security_events`.
- **R-F2 (DELETE needs visibility):** for each purged table, add a `FOR SELECT TO app_migrator` policy with the same expiry predicate as the `FOR DELETE` policy. For `agent_tasks` redaction, add `FOR SELECT` and `FOR UPDATE ... USING (<expired and finished>) WITH CHECK (<redacted state>)`. Positive tests assert counts greater than zero, so a policy gap cannot pass silently.
- **R-F3 (narrow bypass):** `app.reject_mutation()` stays unchanged. Add a new `app.reject_mutation_or_retention()` and attach it only to the append-only tables that are purged: `agent_task_steps`, `ai_usage_ledger`, `audit_events`, `security_events`.
  - It allows only `DELETE`, only when `current_user = 'app_migrator'`, and only when `current_setting('app.retention_purge', true)` equals `TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME`.
  - Each purge function sets the value with a function-level `SET app.retention_purge = '<schema.table>'`, so it ends when the function returns.
  - `agent_tasks`, `agent_approvals`, `action_receipts` and `knowledge_documents` have no append-only trigger and need no bypass.
  - Section 3's claim is corrected: the RLS policies protect against bugs inside the purge functions. They do not limit `app_migrator` in migrations, which owns every object and is trusted.
- **R-F4 (task period):** change `retain_until` in `intelligence/workforce/src/runtime.ts` from 30 days to 1 year, and key redaction on `retain_until`. Redact only finished tasks (`finished_at IS NOT NULL`); a stuck task is never redacted.
- **R-F5 (backdated timestamps):** a `BEFORE INSERT` trigger on each purged table forces the timestamp the purge keys on: `created_at`/`occurred_at` = `now()`; for receipts, `expires_at` = `now() + 30 days` at most. The receipt purge also requires `created_at < now() - interval '30 days'`.
- **R-F6 (task redaction):** add `redacted_at timestamptz NULL`. Redaction sets `input = '{}'`, clears `checkpoint`, `result` and `error` text, and sets `redacted_at`. A shell is deleted only when no step, approval, ledger row or feedback row references it. A test reads every foreign key into `agent_tasks` from `pg_constraint` and fails when the purge does not handle one.
- **R-F7 (knowledge documents):** audit every change of `retain_until`, and purge a document only 7 days after `retain_until` has passed (grace period).
- **R-F8 (performance and concurrency):**
  - add indexes on every expiry column (`security_events.occurred_at`, `audit_events.occurred_at`, `agent_approvals.created_at` and the like);
  - order batches by the expiry column, and select them `FOR UPDATE SKIP LOCKED`;
  - each function sets `lock_timeout` and `statement_timeout`;
  - one job run at a time, under an advisory lock;
  - a NULL or non-positive `batch` returns 0.
- **R-F9 (other personal data):** `conversation_messages`, `sessions`, `invitations`, `outbox_events` and `processed_events` are not covered. Founder question D-14 in `TODO.md`. Out of scope until it is answered.
- **R-F11 (receipt expiry):** after a receipt is purged, retrying the same idempotency key runs the command again. This is the intended contract after 30 days, and it is documented in `core/execution`.

Extra negative tests from the review:

- the runtime or worker sets the setting and then deletes: the delete fails;
- the migrator with the setting on cannot delete from `order_items` or `conversation_messages`;
- the setting does not outlive the function within the same transaction;
- a non-terminal task older than 1 year is not redacted;
- a backdated insert is overridden;
- a task with feedback does not break the run;
- two concurrent runs are safe;
- a NULL or negative `batch` is handled;
- `search_path` is pinned in every function.
