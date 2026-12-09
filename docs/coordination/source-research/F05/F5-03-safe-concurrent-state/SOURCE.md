# F5-03 Long-lived workflow state and safe concurrent messages

- **Requirement (guide p.02, spec §15 supervisory departments):** a long-lived supervisor (e.g. SLA Supervisor, fleet manager) receives concurrent commands (assign, release, shutdown) and runs periodic health checks without interleaving state changes; it drains in-flight handlers before it checkpoints or restarts.
- **License:** MIT (Temporal samples). Upstream copies and license files removed by FOUNDER instruction (FI-0048); F5 is implemented independently, nothing copied, so no notice is owed. Pins in `FILES.md` remain as the internal record.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                        | Reuse                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `temporal-samples-python/message_passing/safe_message_handlers/workflow.py` | Guide's named source. `ClusterManager`: `asyncio.Lock` around node assignment, handlers wait for `cluster_started`, idempotent `assign_nodes_to_job` (returns the existing assignment), `perform_health_checks` marks bad nodes, `all_handlers_finished()` before `continue_as_new`. |
| `.../activities.py`, `README.md`                                            | Health-check and allocation activities; the README lists the safety rules.                                                                                                                                                                                                           |
| `tests/message_passing/safe_message_handlers/workflow_test.py`              | Tests: concurrent updates, idempotent update, continue-as-new with state.                                                                                                                                                                                                            |
| `temporal-samples-typescript/message-passing/safe-message-handlers/src/*`   | Same design in TypeScript (`cluster-manager.ts`, `workflows.ts`, `types.ts`) with `async-mutex` and a Mocha/Temporal test.                                                                                                                                                           |
| `temporal-samples-typescript/mutex/src/*`                                   | Distributed mutex via a lock workflow; reference only (in our stack: a lease row with `SELECT … FOR UPDATE`).                                                                                                                                                                        |

## Port to our stack

The in-memory lock becomes database serialization: one supervisor lease per scope (fencing token), state changes as conditional `UPDATE … RETURNING` in one transaction, idempotency keys on commands (`core/execution` receipts). "Drain before continue-as-new" becomes "stop claiming, finish in-flight, write checkpoint, release lease".

## Dependency closure

None if ported. If the TS sample's in-process lock is reused for a single worker: `async-mutex` (sample pins `^0.5.0`); license and pin not verified here, run the `open-source-research` check first.

## Limitations

Temporal's determinism and replay guarantees do not carry over; our guarantees come from PostgreSQL transactions and fencing.
