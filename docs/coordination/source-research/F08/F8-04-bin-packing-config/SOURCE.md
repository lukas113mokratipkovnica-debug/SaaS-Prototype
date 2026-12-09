# F8-04 Bin-packing and placement configuration (Kubernetes)

- **Requirement (guide p.05 F8-04, spec §14 anti-affinity per node and zone):** use supported scheduler configuration for resource packing and placement.
- **Upstream:** [kubernetes/website](https://github.com/kubernetes/website) `main` @ `81c1bdff7c7b8331d03409611e70fb252e3aceff` (2026-12-09). The website has no release tags; the published page is kubernetes.io/docs/concepts/scheduling-eviction/resource-bin-packing/.
- **License:** **CC-BY-4.0** (documentation, not Apache). `../LICENSES/CC-BY-4.0-kubernetes-website.txt`. Commercial use allowed with attribution. Copy only YAML snippets into config, credit "Kubernetes documentation, CC BY 4.0".
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                             | Reuse                                                                                                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resource-bin-packing.md`        | `KubeSchedulerConfiguration` with `NodeResourcesFit` `MostAllocated` or `RequestedToCapacityRatio` and per-resource weights (incl. GPU extended resources). |
| `topology-spread-constraints.md` | `topologySpreadConstraints` on `topology.kubernetes.io/zone` with `maxSkew`, `whenUnsatisfiable`. Spread worker replicas across A/B/C.                      |
| `assign-pod-node.md`             | `podAntiAffinity` (required/preferred) for primary vs standby pods; node affinity for GPU pools.                                                            |

## Target integration point

Proposed `infra/k8s/` scheduler profile and Helm values for platform workers. Spec §14: anti-affinity per replica/critical group, not a global ban on same-type workers per zone.

## Limitations

- Changing the default scheduler profile needs control-plane access (not available on most managed clusters; use a second scheduler profile).
- Simulated zones (kind labels) are not availability evidence (guide p.06).
