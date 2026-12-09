# F7-06 Canary deployment configuration

- **Requirement (guide p.04, spec §17 expansion pipeline and §24 CI/CD):** staged canary with pause for human approval, automated analysis, rollback.
- **Upstream:** [argoproj/argo-rollouts](https://github.com/argoproj/argo-rollouts) @ `a625c4e7d069c9feea1797b0c76ee7436fef01a5` (2026-12-09; latest release v1.11.0). Install the controller from the v1.11.0 release, not master.
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-argo-rollouts.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                  | Reuse                                                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `examples/rollout-canary.yaml`        | Canary steps: `setWeight: 20` then `pause: {}` (indefinite, resumed by approval), then automated 40/60/80/100. |
| `examples/rollout-analysis-step.yaml` | Analysis step gating promotion.                                                                                |
| `examples/analysis-templates.yaml`    | `AnalysisTemplate` metrics (success rate etc.) for automatic abort/rollback.                                   |

## Target integration point

Proposed `infra/k8s/` Helm values for platform services and released modules. The indefinite `pause: {}` maps to the Founder/human approval gate; promotion via our release service, not by the agent.

## Limitations

- Kubernetes only; Compose-first deployments need a manual canary (feature flag percentage) until K8s is adopted.
- Examples use demo images and no traffic router; weights without a router are replica ratios only.
- Analysis metrics must be our KPIs (error rate, p95, business outcome); per-tenant module canaries are an app-level feature flag concern, not Argo.
