# F7-03 Coding agent loop and bounded retries

- **Requirement (guide p.04, spec §17):** reference loop for autonomous development tasks: step/observe, requery on format errors, blocked actions, cost and time limits, retry across attempts with a reviewer choosing the best patch.
- **Upstream:** [SWE-agent/SWE-agent](https://github.com/SWE-agent/SWE-agent) @ `3ea751c087f32b16e039a2233dd6eefecef325d5` (2026-07-16; latest tag v1.1.0). Runtime dependency `swe-rex` 1.4.0.
- **License:** MIT, no NOTICE. `../LICENSES/MIT-SWE-agent.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                         | Reuse                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sweagent/agent/agents.py`   | `DefaultAgent.forward_with_handling` (requery up to `max_requeries=3` on format error, blocked action, bash syntax error), `attempt_autosubmission_after_error`, `_TotalExecutionTimeExceeded`, `RetryAgent` (per-attempt cost budget capped by `retry_loop.cost_limit`, hard stop at 1.1x). Reference only. |
| `sweagent/agent/reviewer.py` | `ScoreRetryLoop`, `ChooserRetryLoop`, `Reviewer`: bounded attempts and independent review of candidate patches.                                                                                                                                                                                              |
| `tests/test_agent.py`        | Test cases for requery, blocked actions, autosubmission. Port scenarios to our tests.                                                                                                                                                                                                                        |
| `pyproject.toml`             | Dependency closure.                                                                                                                                                                                                                                                                                          |

## Target integration point

Expansion job state machine in proposed `apps/expansion-lab`: attempt budget, token/cost budget, wall clock, kill switch, reviewer gate. Implement in our engine; do not run SWE-agent as a second orchestrator.

## Limitations and risks

- Repo activity is slowing (last commit 2026-07-16).
- **PyPI name `sweagent` (0.0.1) is not the current package**; install only from git at the pinned commit if ever needed.
- Agent reviewer is the same model family; spec requires independent regression/negative tests not written by the same agent.
