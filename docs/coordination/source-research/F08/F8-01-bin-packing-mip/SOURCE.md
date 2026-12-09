# F8-01 Exact bin-packing MIP

- **Requirement (guide p.05 F8-01, spec §14):** offline/planning workload packing under resource constraints. Spec: "best-fit/weighted fair first; OR-Tools for offline/planning optimisation when useful".
- **Upstream:** [google/or-tools](https://github.com/google/or-tools) branch `stable` @ `100f66e6242ab8bf8d32feb8f3bf086db66ae2b5` (2026-09-17; release v9.15). PyPI `ortools` 9.15.6755.
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-or-tools.txt`. Each sample keeps its Apache header.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                       | Reuse                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `bin_packing_mip.py`       | Guide file. `x[i,j]` assignment + `y[j]` bin-used variables, capacity constraint, minimise bins. Template for "fewest nodes/slots". |
| `multiple_knapsack_mip.py` | Fixed bins with different capacities, maximise packed value. Closer to "place prioritised tasks onto existing workers".             |

## Target integration point

Proposed `core/capacity/planner` (Python batch service or sidecar job): offline plan and what-if (N-1 zone loss) calculations. Online placement stays in our deterministic best-fit scheduler (custom gap).

## Limitations

- Single dimension (weight). Extend to CPU, RAM, VRAM, inference concurrency as separate constraints.
- SCIP/CBC MIP backend; solve time grows fast. Use time limits and fall back to heuristic. Not for the per-request hot path.
- No zone, anti-affinity or tenant fairness constraints (see F8-02).
