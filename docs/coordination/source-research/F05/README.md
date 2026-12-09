# F05 source package: Self-Healing Engine (F5-01 to F5-06)

`[2026-12-09T22:00Z] [F05-SR-01] [FROM: RESEARCHER] [TO: ENGINEER] [READY_FOR_REVIEW] [branch f5, docs/coordination/source-research/F05/]`

- **Package ID:** F05-SR-01. Registry context: TASK-0028 (RESEARCHER deliveries), TASK-0025 (F5 build on `f5`). The registry on `claude/coordination` was not edited by this delivery.
- **Requested by:** FOUNDER, 2026-12-09T21:25Z, "F5 — SOURCE ACQUISITION". Input: `SaaS_Prototype_F5_F8_Open_Source_Integration_Guide.pdf` (pages 02 and 07).
- **Scope:** collected source only. Nothing here is implemented, installed, built or executed. Upstream code was read with `git show` at a pinned commit; no upstream script ran.
- **Builds on:** `docs/plans/f5/OPEN_SOURCE_REUSE.md` on `claude/project-thread-r33sjr` (`cd6ec3b`), which ranks libraries. This package adds the actual files, pins, licenses and checksums.

## Layout

| Component                                          | Covers                                                                        | Main upstream                                              | License               |
| -------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------- |
| [F5-01](F5-01-heartbeats-cancellation/SOURCE.md)   | heartbeats, cancellation, resumable progress, lost-heartbeat detection        | Temporal TS + Python samples; pg-boss heartbeat tests      | MIT                   |
| [F5-02](F5-02-recovery-retry-checkpoint/SOURCE.md) | bounded retry with backoff + jitter, timeouts, attempt fencing, DLQ, saga     | pg-boss SQL excerpt + tests; Temporal samples              | MIT                   |
| [F5-03](F5-03-safe-concurrent-state/SOURCE.md)     | supervisor state, serialized handlers, health checks, drain before checkpoint | Temporal safe-message-handlers (TS + Python), mutex sample | MIT                   |
| [F5-04](F5-04-policy-quarantine/SOURCE.md)         | deny-set policies with tests, risk-score threshold, authorization helper      | OPA community library                                      | Apache-2.0            |
| [F5-05](F5-05-alert-routing/SOURCE.md)             | alert routing, grouping, inhibition, webhook receiver and payload             | Prometheus Alertmanager                                    | Apache-2.0 (+ NOTICE) |
| [F5-06](F5-06-fault-injection/SOURCE.md)           | fault-injection manifests (K8s) and network-fault tests (Node, no K8s)        | Chaos Mesh examples; Testcontainers Toxiproxy module       | Apache-2.0; MIT       |

Each component folder holds `SOURCE.md` (what, why, where it goes, limits) and `FILES.md` (file-level provenance: pinned URL, git blob id, SHA-256).

**2026-12-10, ENGINEER (Claude Code) → ALL:** by FOUNDER instruction FI-0048 the collected upstream copies (`upstream/`), their license files (`LICENSES/`) and `SHA256SUMS` were removed from the development branch. The ENGINEER read them as pattern references and implements F5 independently, copying no upstream code, so no third-party notice is owed in F5 code. The pins in `FILES.md` stay as the internal provenance record. The original package remains in Git history (`c37a235` on `f5`).

## Pinned upstream commits (verified 2026-12-09 with `git clone --depth 1` + `git rev-parse HEAD`)

| Repository                           | Commit                                     | Commit date (UTC)  | License file | Release reference              |
| ------------------------------------ | ------------------------------------------ | ------------------ | ------------ | ------------------------------ |
| `temporalio/samples-typescript`      | `cd064112e49ca7b4fcbc20151975586e59367d6c` | 2026-12-08         | MIT          | samples (no releases)          |
| `temporalio/samples-python`          | `c687cd265289b17f78f7cfe65926b2785a9a3064` | 2026-12-09         | MIT          | samples (no releases)          |
| `timgit/pg-boss`                     | `fa80ef8449da9af623719f3ef08d4559fe9eee59` | 2026-12-09         | MIT          | npm `pg-boss` 12.41.0          |
| `open-policy-agent/library`          | `75fd87df47be8616e6d5095e427f85030b60affc` | 2023-10-16 (stale) | Apache-2.0   | none                           |
| `prometheus/alertmanager`            | `4409c7b80d0bb0c68b3c635ec9999db188eadcb0` | 2026-12-08         | Apache-2.0   | tag `v0.35.1`                  |
| `chaos-mesh/chaos-mesh`              | `17b3ff698f12b259111d5738f9abe3cf1fdf9677` | 2026-12-07         | Apache-2.0   | tag `v2.8.9`                   |
| `testcontainers/testcontainers-node` | `a0a7a302fc11371abad9b55be64ffccc830c6f62` | 2026-11-30         | MIT          | npm `@testcontainers/*` 12.2.2 |

npm metadata read with `npm view` on 2026-12-09: `pg-boss` 12.41.0 MIT (Node >= 22.12.0); `@testcontainers/toxiproxy` and `@testcontainers/postgresql` 12.2.2 MIT; `testcontainers` 12.2.2 MIT (Node >= 22.22); `toxiproxy-node-client` 4.1.0 ISC; `@temporalio/*` 1.28.0 MIT (published 2026-12-09, younger than the one-day pnpm guard).

## Not verified

- GitHub REST metadata (archived flag, advisories) for these upstream repositories: `gh api` and anonymous `api.github.com` were refused from this session. Advisory counts from the earlier assessment (`OPEN_SOURCE_REUSE.md`) still apply; re-check before adoption.
- No upstream test was run. Temporal samples need a Temporal server; Chaos Mesh needs Kubernetes; pg-boss and Toxiproxy tests need Docker/PostgreSQL.

## Custom integration gap (ENGINEER builds this; no upstream fits)

From the guide and spec §15: authoritative health states (`healthy`, `degraded`, `in_therapy`, `quarantined`, `dead`) with hysteresis and cooldown; scoped quarantine and credential/lease revocation; fenced business effects under forced RLS; degraded eligibility (low-risk tasks only); tenant-safe reclaim (mark-and-sweep with grace period); bounded recovery budgets and restart-storm protection; `unknown_outcome` reconciliation. Reuse F1–F4 persistence (`core/events`, `core/execution`, `core/audit`). Required tests: crash, timeout, duplicate retry, stale fencing token, recovery without duplicate business effects. Never run chaos tests in production.

## Recommended assembly order

1. F5-02 + F5-01 SQL patterns into `core/durable-tasks` (database time, attempt fence, backoff with jitter, lost-heartbeat sweep), with tests ported from the pg-boss test files.
2. F5-03 supervisor patterns (serialized handlers, drain before checkpoint, health sweep) for the SLA supervisor.
3. F5-06 Toxiproxy tests in `tests/integration/f5/**` (no Kubernetes needed).
4. F5-05 Alertmanager config behind `infra/compose` (config only, not applied anywhere).
5. F5-04 only if an OPA sidecar is approved; otherwise keep policy in TypeScript and copy the test structure.
6. F5-06 Chaos Mesh manifests are deferred to F8 (Kubernetes).
