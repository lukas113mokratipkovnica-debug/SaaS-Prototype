# F7-04 Coding agent configuration

- **Requirement (guide p.04):** adapt only needed configuration fields, permissions and execution limits.
- **Upstream:** SWE-agent/SWE-agent @ `3ea751c087f32b16e039a2233dd6eefecef325d5`, `config/default.yaml` (69 lines).
- **License:** MIT. `../LICENSES/MIT-SWE-agent.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| Section                                                            | Reuse                                                                                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `agent.templates`                                                  | Instance / next-step template structure (problem statement, working dir, observation). Rewrite prompts for our module SDK tasks. |
| `agent.tools.env_variables`                                        | Non-interactive shell settings (no pagers, no progress bars).                                                                    |
| `agent.tools.bundles`, `registry_variables.SUBMIT_REVIEW_MESSAGES` | Review-before-submit step that shows the diff and requires reverting test edits.                                                 |
| `agent.history_processors`                                         | Context trimming.                                                                                                                |

## Target integration point

Versioned expansion job profile (`agent_profiles` row, spec §11): tools allowed, templates, `max_requeries`, cost limit, time limit, allowed paths. Stored server-side; the agent cannot change it.

## Limitations

- The file has **no cost, time or permission limits**; upstream sets `per_instance_cost_limit`, `total_cost_limit`, timeouts via CLI/model config. We must define them ourselves.
- Prompt says tests are pre-written and must not be modified; our policy: agent cannot edit quality gates or protected paths (enforced by CODEOWNERS and the sandbox, not the prompt).
