# F8-12 Kubernetes canary releases (Argo Rollouts, from F07 decision 2)

- **Requirement (F07 F7-06 and decision 2, spec §17 and §24):** staged canary with human pause, analysis-gated rollback, once on Kubernetes.
- **Upstream:** [argoproj/argo-rollouts](https://github.com/argoproj/argo-rollouts) tag `v1.11.0` @ `4087e5cf7861c002e65dbb9052658a0f9fde46a7` (2026-12-08).
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-argo-rollouts.txt`.
- **Install pin:** `../RELEASE-ASSETS.md` (`install.yaml` v1.11.0, SHA-256 recorded, not committed).
- **Pins and file provenance:** `FILES.md`.

## Relation to F07

F07 collected `rollout-canary.yaml`, `rollout-analysis-step.yaml`, `analysis-templates.yaml` from `master` @ `a625c4e7`. Checked here: identical blobs at tag v1.11.0. Added: background analysis and a traffic-router example.

## What to take

| File                                                    | Reuse                                                                                                                                                                                         |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rollout-canary.yaml`                                   | 20% → indefinite `pause: {}` (human approval) → 40/60/80/100.                                                                                                                                 |
| `rollout-analysis-step.yaml`, `analysis-templates.yaml` | Analysis step gating promotion.                                                                                                                                                               |
| `rollout-background-analysis.yaml`                      | Continuous analysis during the whole rollout (auto-abort).                                                                                                                                    |
| `traffic-management/rollout-linkerd.yaml`               | Real traffic weights via a router (example uses SMI with Linkerd). The SMI spec is archived; prefer the Gateway API traffic-router plugin. Without a router, weights are replica ratios only. |

## Limitations

- Demo images (`argoproj/rollouts-demo`, `alpine:3.8`); replace. Analysis metrics must be our Prometheus KPIs.
- Choice of traffic router (Linkerd, Istio, Gateway API plugin) is open; no mesh exists yet.
- Promotion is done by our release service after Founder/human approval, never by an agent.
