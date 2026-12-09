# F5-01 Heartbeats, cancellation and activity progress

- **Requirement (guide p.02, spec §15 SLA Supervisor):** a running task reports liveness and progress; a lost heartbeat is detected on database time; cancellation reaches the running step; a restarted attempt resumes from the last reported progress.
- **License:** MIT (Temporal samples TS and Python, pg-boss). Notices: `../LICENSES/MIT-temporal-samples-typescript.txt`, `../LICENSES/MIT-temporal-samples-python.txt`, `../LICENSES/MIT-pg-boss.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                                 | Reuse                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `temporal-samples-typescript/activities-cancellation-heartbeating/src/activities.ts` | Guide's named source. Pattern: `heartbeat(progress)` after each unit of work; resume from `heartbeatDetails`; catch `CancelledFailure`, clean up, rethrow. Port as: worker calls `touch(taskId, attempt, progress)`; resume reads the last stored progress. |
| `.../src/workflows.ts`, `.../src/cancellation-scopes.ts`                             | Caller side: heartbeat timeout + cancellation scope, then wait for the step to acknowledge cancellation before cleanup.                                                                                                                                     |
| `temporal-samples-typescript/timer-progress/src/workflows.ts`                        | Progress exposed through a read-only query; maps to a read-only task status endpoint.                                                                                                                                                                       |
| `temporal-samples-python/hello/hello_activity_heartbeat.py`                          | Same pattern in Python (guide lists it under F5-02 too).                                                                                                                                                                                                    |
| `pg-boss/test/heartbeatTest.ts`                                                      | Test cases to port to Vitest against our PostgreSQL: auto-heartbeat during work, failure by heartbeat timeout, manual `touch` extends liveness, `touch` on a non-active job affects 0 rows, retry after heartbeat timeout keeps its config.                 |

SQL for lost-heartbeat detection and `touch` with an attempt fence is in `../F5-02-recovery-retry-checkpoint/upstream/pg-boss/src/plans.excerpt.ts.txt` (`heartbeatLost`, `touchJobs`, `attemptFence`).

## Target integration point

`core/durable-tasks` (requested in CL-0029): `heartbeat_at`, `heartbeat_seconds`, `progress` columns on the task/attempt row; a supervisor sweep that fails attempts whose `heartbeat_at + heartbeat_seconds < now()`. Tests in `tests/integration/f5/**`.

## Limitations

- Temporal is not adopted (ADR-0002, PostgreSQL first). The Temporal files are patterns; do not add `@temporalio/*`.
- Spec: never remove an active resource on one missed heartbeat. Use N missed beats (pg-boss uses `INSTANCE_QUIET_BEATS` for instances) plus grace period before reclaim.
- Liveness must be decided with `now()` in SQL, not `Date.now()` (gap found in F4 runtime, CL-0027).
