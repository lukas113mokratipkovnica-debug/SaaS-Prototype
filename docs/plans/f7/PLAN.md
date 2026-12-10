# F7 — Self-Expanding Engine: plan and state

Branch `f7`, task TASK-0038, directive FI-0102. Our own implementation; upstream agent and sandbox projects are read for ideas only (FI-0048). Nothing is downloaded, no model is called for real, nothing is deployed.

## Reuse decision (what each F7 item builds on)

| Item                      | Reuse                                                                                                                              | Built new                                                                                                                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F7-01 Agent SDK           | F4 profiles (identity, tier, autonomy, tools, budgets, version), tool registry and Policy Guard, model gateway (model-independent) | engineering role catalog, skill descriptors, versioned agent configurations, agent-to-agent messages through the server                                                                                                                     |
| F7-02 Sandbox             | F5 durable tasks, leases and supervision for sandbox workers                                                                       | `SandboxProvider` interface with enforced limits (network off, non-root, CPU/memory/process/time, no secrets), execution records, orphan cleanup. Real runtime (gVisor or a container runtime) needs a host decision: not in this container |
| F7-03 Agent loop          | F4 runtime bounds (steps, tool calls, tokens, timeout), F5 checkpoints and idempotency                                             | slice 1: retries with backoff and jitter, error classes, loop guard, budget meter (`intelligence/expansion`)                                                                                                                                |
| F7-04 Engineering agents  | F7-01 catalog; F4 axes (tier, autonomy, permissions independent)                                                                   | eleven role definitions with scoped capabilities, budgets and policies; activation by task requirements                                                                                                                                     |
| F7-05 Validation pipeline | F6 frozen suites and promotion gate pattern; `pnpm run verify` and integration tests as the checks                                 | proposal registry: proposal → workspace → change → checks → independent evaluation → report → approval; a failed candidate can never be approved                                                                                            |
| F7-06 Canary              | F6 promotion and rollback pattern; F5 health                                                                                       | slice 1: canary decision policy (10/30/50/100, samples, security gate, human approval never by the author, rollback); next: release records and audit                                                                                       |

## Slices

| Slice                                                                                                      | State                                                                                                              |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1. Expansion core: retries, error classes, loop guard, budget, canary policy                               | Built, 16 unit tests, `f7` @ `e75d300`                                                                             |
| 2. Proposal registry (F7-05 steps 1, 2, 9, 10) with separation of duties, append-only evidence, forced RLS | Built, 7 integration tests                                                                                         |
| 3. Engineering role catalog and versioned agent configurations (F7-01, F7-04)                              | Built: 11 roles, activation, narrowing configs, handoff routes, factory to Tier 5 profiles                         |
| 4. Sandbox provider interface and execution records; a stub provider labelled as such (F7-02)              | Built: spec checks, command table, manager (concurrency, reaping), append-only `sandbox_runs`; no real runtime yet |
| 5. Release records with canary stages and rollback audit (F7-06)                                           | Planned                                                                                                            |

## Limits stated now

- No real isolated execution exists until a sandbox runtime is approved and installed on a host that supports it.
- GitHub CI does not run (billing, CL-0046); local gates are the evidence until that is fixed.
- Every slice needs an independent review before it can be called done.
