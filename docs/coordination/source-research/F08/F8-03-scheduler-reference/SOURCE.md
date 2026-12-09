# F8-03 Kubernetes scheduler filtering and scoring (reference only)

- **Requirement (guide p.05 F8-03):** reference resource filtering and scoring. **Do not fork or copy scheduler internals into the application.**
- **Upstream:** [kubernetes/kubernetes](https://github.com/kubernetes/kubernetes) tag `v1.37.4` @ `f1f5c455cad34a306c94bf844cc68f5feb1ee861` (2026-12-08). The guide links `master`; pinned to the release tag instead.
- **License:** Apache-2.0. `../LICENSES/Apache-2.0-kubernetes.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to read

| File                                           | Pattern                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| `noderesources/fit.go`                         | Filter: request vs allocatable per resource, insufficient-resource reasons. |
| `noderesources/resource_allocation.go`         | Shared scorer, weighted per resource.                                       |
| `noderesources/most_allocated.go`              | Bin-packing score (prefer fuller nodes).                                    |
| `noderesources/least_allocated.go`             | Spreading score (prefer emptier nodes).                                     |
| `noderesources/balanced_allocation.go`         | Balance across resource dimensions (avoid fragmentation).                   |
| `noderesources/requested_to_capacity_ratio.go` | Piecewise-linear utilisation-to-score shape.                                |
| `interpodaffinity/filtering.go`                | Required anti-affinity check (primary/standby separation).                  |

## Target integration point

Design reference for our logical-agent scheduler (filter → score → reserve). Reimplement the ideas in TypeScript in `core/execution` scheduling; no Go code is imported.

## Limitations

- Internal Go APIs (`fwk.*`, `framework.*`) change every minor release; no stability contract.
- Physical pod scheduling stays with kube-scheduler; spec §14: "do not create a pod per logical agent".
