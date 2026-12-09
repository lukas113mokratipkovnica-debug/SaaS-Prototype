# F8-05 Batch admission and quotas (Kueue)

- **Requirement (guide p.05 F8-05, spec §14):** batch admission and quota; keep interactive queues separate. Guide: "Kueue serves batch admission, not interactive task dispatch."
- **Upstream:** [kubernetes-sigs/kueue](https://github.com/kubernetes-sigs/kueue) tag `v0.21.0` @ `4a96ab96c2a68a43d735d70bf75d2d7f38f47b17` (2026-11-30). Guide links `main`; pinned to the release.
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-kueue.txt`.
- **Install pin:** `../RELEASE-ASSETS.md` (`manifests.yaml` v0.21.0, SHA-256 recorded, not committed).
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                             | Reuse                                                                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `quick-start.md`                                                 | Guide file. Install and first ClusterQueue/LocalQueue/Job flow.                                |
| `getting-started/quick-start-setup.yaml`, `quick-start-job.yaml` | Minimal ResourceFlavor + ClusterQueue + LocalQueue + suspended Job.                            |
| `admin/single-clusterqueue-setup.yaml`                           | Single queue with CPU/memory nominal quota.                                                    |
| `admission-fs/admission-fair-sharing-setup.yaml`                 | Admission fair sharing between LocalQueues (tenant fairness for batch).                        |
| `tas/sample-queues.yaml`, `tas/sample-job-required.yaml`         | Topology-aware scheduling: Topology levels (zone/rack/host) and a job that must fit one level. |

## Target integration point

Proposed `infra/k8s/kueue/` for batch workloads only: model training/eval jobs (F6), sandbox build jobs (F7), offline planning (F8-01/02). One LocalQueue per workload class, not per tenant workspace; tenant quotas stay in our database.

## Limitations

- Kueue admits Kubernetes Jobs; logical agent tasks are not pods and never go through Kueue.
- Version-specific CRD fields (`v1beta2` in v0.21); check before copying.
