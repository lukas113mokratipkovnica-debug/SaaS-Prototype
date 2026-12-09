# F8-02 CP-SAT constrained placement

- **Requirement (guide p.05 F8-02, spec §14 hard/soft constraints):** constrained placement; benchmark against simple heuristics before choosing a solver.
- **Upstream:** [google/or-tools](https://github.com/google/or-tools) `stable` @ `100f66e6242ab8bf8d32feb8f3bf086db66ae2b5` (v9.15; PyPI `ortools` 9.15.6755).
- **License:** Apache-2.0. `../LICENSES/Apache-2.0-or-tools.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                        | Reuse                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `binpacking_problem_sat.py` | Guide file. Integer load per bin, slack variables, maximise bins with slack (spare capacity). Maps to "keep standby headroom".                                |
| `bin_packing_sat.py`        | Minimise used bins with CP-SAT (direct comparison with F8-01 MIP).                                                                                            |
| `multiple_knapsack_sat.py`  | Value-maximising packing on fixed bins.                                                                                                                       |
| `assignment_groups_sat.py`  | Allowed-combination constraints via `model.add_allowed_assignments` (table constraint). Pattern for primary/standby pairs that must not share a node or zone. |

## Target integration point

Same planner as F8-01. Encode hard constraints from spec §14 (primary/standby never same node or failure zone, residual capacity, entitlement, data residency, atomic reservation) as constraints; soft constraints (cost, fragmentation, locality, fairness) as weighted objective.

## Limitations

- Samples are toy-sized; benchmark against best-fit decreasing on realistic snapshots before adoption (guide).
- Solver output is a proposal; reservations stay atomic in PostgreSQL (lease + fencing), not in the solver.
