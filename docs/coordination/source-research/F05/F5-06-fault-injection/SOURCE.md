# F5-06 Fault injection manifests and tests

- **Requirement (guide p.02, spec §F5 gate "failure injection, stale fencing and dedup tests pass", testing: worker kill, lost heartbeat, DB connection loss, broker outage, duplicate event):** controlled, non-production resilience exercises. Never run chaos tests in production.
- **Licenses:** Chaos Mesh Apache-2.0 (each manifest carries its own Apache header); Testcontainers Node MIT; `toxiproxy-node-client` ISC (npm metadata). Upstream copies and license files removed by FOUNDER instruction (FI-0048); F5 is implemented independently, nothing copied, so no notice is owed. Pins in `FILES.md` remain as the internal record.
- **Pins and file provenance:** `FILES.md`.

## A. Now (F5, no Kubernetes): Toxiproxy + Testcontainers

| File                                                                             | Reuse                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `testcontainers-node/packages/modules/toxiproxy/src/toxiproxy-container.test.ts` | Working test pattern: start Toxiproxy, create a proxy in front of a container, add a `latency` toxic, `setEnabled(false)` to cut the connection, assert behavior, remove toxics. Upstream already uses Vitest-style `describe/it`; point it at PostgreSQL behind the proxy. |
| `.../toxiproxy-container.ts`, `index.ts`, `package.json`                         | How the module wires `toxiproxy-node-client`; dependency list.                                                                                                                                                                                                              |

Scenarios to build with it (spec): DB connection loss during commit → no duplicate effect after retry; latency beyond lease TTL → stale holder's write rejected by fencing token; connection cut mid-heartbeat → attempt failed by sweep, not before N missed beats; recovery reconnects without manual action.

Dependency closure (dev only): `@testcontainers/toxiproxy@12.2.2` → `testcontainers ^12.2.2` (MIT, Node >= 22.22) + `toxiproxy-node-client ^4.1.0` (ISC); `@testcontainers/postgresql@12.2.2` (MIT). Needs Docker in CI. Run `open-source-research` and record in `docs/INTEGRATIONS.md` before adding.

## B. Later (F8, Kubernetes): Chaos Mesh manifests

| Files (`chaos-mesh/examples/`)                                                                             | Fault                                                      |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `pod-kill-example.yaml`, `pod-failure-example.yaml`, `container-kill-example.yaml`                         | worker crash / unavailability                              |
| `network-delay-example.yaml`, `network-loss-example.yaml`, `network-partition-example.yaml`                | slow links, packet loss, zone partition                    |
| `io-delay-example.yaml`, `io-errno-example.yaml`                                                           | slow or failing disk (database volume)                     |
| `time-chaos-example.yaml`                                                                                  | clock skew (proves leases use database time)               |
| `burn-cpu.yaml`, `cause-pod-oom.yaml`                                                                      | resource pressure → `degraded` health                      |
| `dns-chaos-example.yaml`                                                                                   | provider/DNS outage                                        |
| `schedule-podchaos.yaml`                                                                                   | recurring game-day schedule                                |
| `statuscheck-example.yaml`, `workflow/serial.yaml`, `workflow/parallel.yaml`, `workflow/status-check.yaml` | multi-step experiments that abort on a failed status check |

Use: copy, change namespace/label selectors to a dedicated non-production namespace, add the abort status check. Chaos Mesh `v2.8.9` is the latest release tag; CRD fields must be checked against that version (files are from `master` at the pinned commit).

## Limitations

- Chaos Mesh needs Kubernetes and privileged DaemonSets: never install in a shared or production cluster; restrict its RBAC to the test namespace.
- No upstream test was run in this session.
