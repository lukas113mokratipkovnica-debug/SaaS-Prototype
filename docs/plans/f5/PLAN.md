# F5 — Self-Healing Engine: what is built and where

Branch `f5`. Source package: `docs/coordination/source-research/F05/` (F05-SR-01). Decision: [ADR-0050](ADR-0050-durable-execution-on-postgresql.md).

| Component | Built                                                                                                                                                                                                        | Code                                                                 | Tests                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------- |
| F5-01     | Heartbeats extend the lease and store progress; cancellation through the heartbeat; resume from progress                                                                                                     | `core/durable-tasks/src/tasks.ts`                                    | `tests/integration/f5/durable-tasks.test.ts`         |
| F5-02     | State machine, bounded retry with jitter on database time, dead letter + replay, fenced local steps (no duplicate effects), external steps with unknown outcome and reconciliation, checkpoints with SHA-256 | `tasks.ts`, `effects.ts`, `backoff.ts`, migration `20270110000000`   | same                                                 |
| F5-03     | Worker health: probation, hysteresis, cooldown, therapy, quarantine with independent release, mark-and-sweep reclaimer, restart-storm budget, lease revocation                                               | `core/durable-tasks/src/health.ts`                                   | `tests/integration/f5/health.test.ts`                |
| F5-04     | Deny-set policy in TypeScript: claim eligibility by health and risk, health transitions, retry outcome                                                                                                       | `core/durable-tasks/src/policy.ts`                                   | `core/durable-tasks/src/policy.test.ts`              |
| F5-05     | Incidents with dedup; Alertmanager v4 webhook intake with bearer check; Alertmanager routing config                                                                                                          | `core/durable-tasks/src/incidents.ts`, `infra/compose/alertmanager/` | `tests/integration/f5/incidents.test.ts`, unit tests |
| F5-06     | Failure injection: connection cut inside a transaction, network partition, recovery, latency past lease expiry                                                                                               | `tests/integration/f5/fault-proxy.ts`                                | `tests/integration/f5/fault-injection.test.ts`       |

## Not done (NOT READY items)

- **Wiring:** the supervisor loop (sweep, evaluate, reclaim) is not started by `apps/worker`, and the incident webhook route is not mounted in `apps/api`. Both apps belong to other tasks; the functions are ready to mount.
- **Metrics:** no OpenTelemetry/Prometheus exporter yet, so Alertmanager has no F5 alert rules to route.
- **Chaos Mesh:** deferred to F8 (Kubernetes). Multi-zone failover is not provable locally.
- **Alertmanager config:** `amtool check-config` NOT RUN (no binary in this environment); YAML parses.
- **Review:** security-critical (leases, RLS, grants): needs an independent review before `dev`.
