# F8-06 Queue-driven autoscaling (KEDA)

- **Requirement (guide p.06 F8-06, spec §14 autoscaling with hysteresis, cooldown, min/max, cost limits):** adapt queue-driven scaling to the installed KEDA version and actual queue metrics.
- **Upstream docs:** [kedacore/keda-docs](https://github.com/kedacore/keda-docs) `main` @ `c4ddb41d59ef8c768ca707df52e06adac4c4a7ed` (2026-12-09), folder `content/docs/2.21/`.
- **Upstream code (version match):** [kedacore/keda](https://github.com/kedacore/keda) tag `v2.21.1` @ `43b5dfcd7a0a8a08e328b65667464986f60ee12c` (2026-11-16). Docs 2.21 match this release.
- **License:** Apache-2.0 (both). `../LICENSES/Apache-2.0-keda-docs.txt`.
- **Install pin:** `../RELEASE-ASSETS.md` (`keda-2.21.1.yaml`, SHA-256 recorded, not committed).
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                               | Reuse                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `scalers/postgresql.md`            | **Recommended.** Scale workers on a SQL query (e.g. pending jobs count). Matches our PostgreSQL-backed queue. |
| `scalers/redis-cluster-streams.md` | Guide file. Only if Redis/Valkey Cluster Streams are adopted (see decision 1).                                |
| `scalers/nats-jetstream.md`        | If NATS JetStream is introduced (ARCHITECTURE: "on measured need").                                           |
| `concepts/scaling-deployments.md`  | ScaledObject behaviour, `cooldownPeriod`, `pollingInterval`, scale to zero.                                   |
| `reference/scaledobject-spec.md`   | `advanced.horizontalPodAutoscalerConfig.behavior` (stabilisation windows = hysteresis), min/max replicas.     |

## Target integration point

Proposed `infra/k8s/keda/` ScaledObjects for `apps/worker` and inference pools. The SQL query reads a read-only view over queue depth; use a dedicated low-privilege role (no access to tenant data).

## Limitations

- Examples use `namespace: default` and plain env passwords; use `TriggerAuthentication` with secrets from the secret store.
- KEDA scales replicas only; node capacity needs Cluster Autoscaler/Karpenter (pinned, not collected).
- Cost ceilings and approval for spend beyond budget stay in our code (spec §14).
