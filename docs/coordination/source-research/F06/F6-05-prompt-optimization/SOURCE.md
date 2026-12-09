# F6-05 Prompt optimization (evaluation-driven)

- **Requirement (guide p.03, spec M2):** evaluation-driven prompt optimization with measurable baselines and rollback.
- **License:** MIT. Notice: `../LICENSES/MIT-dspy.txt`.
- **Pins and file provenance:** `FILES.md`. PyPI `dspy` 3.5.0 MIT.

## What to take

| File                                              | Reuse                                                                                                                                                                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dspy/docs/docs/learn/optimization/optimizers.md` | Guide's named source. Optimizer families (few-shot, instruction optimization, finetuning, meta), which one to use by data size, `compile` usage, saving and loading optimized programs (the rollback artifact). |
| `optimization/overview.md`                        | Workflow: baseline first, then optimize, then re-evaluate on a held-out set.                                                                                                                                    |
| `evaluation/overview.md`, `metrics.md`, `data.md` | Metric functions and train/dev split guidance that make the baseline measurable.                                                                                                                                |
| `pyproject.toml`                                  | Dependency closure.                                                                                                                                                                                             |

## Target integration point

Python evaluation service or offline job. Output is a versioned prompt artifact (instructions + demos) stored in the procedural-memory registry, promoted only after the evaluation gate; previous version kept for rollback.

## Limitations

- Docs only (as the guide names); no DSPy code copied. Adopt the package rather than copying internals.
- Optimizers call the LLM many times; budget and log every run. Demos must not contain other tenants' data.
