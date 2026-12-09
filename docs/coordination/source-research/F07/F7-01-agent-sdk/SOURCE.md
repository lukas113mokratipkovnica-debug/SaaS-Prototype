# F7-01 Agent SDK, custom tools, workspaces, GitHub workflow examples

- **Requirement (guide p.04, spec §17):** one coding-agent engine for the Expansion Lab: agent + LLM + tools, custom tools, confirmation/security policy, stuck detection, cancellation, remote sandboxed workspace, PR workflow.
- **Upstream:** [OpenHands/software-agent-sdk](https://github.com/OpenHands/software-agent-sdk) @ `f2cdcb011a73e99bf61494351587eed4c844048e` (2026-12-09). PyPI `openhands-sdk`, `openhands-tools`, `openhands-workspace` 1.67.0 (Python >= 3.12).
- **License:** MIT, no NOTICE file. `../LICENSES/MIT-software-agent-sdk.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                                                           | Reuse                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `examples/01_standalone_sdk/01_hello_world.py`                                                                 | Minimal agent/LLM/conversation wiring.                                                                                     |
| `.../02_custom_tools.py`                                                                                       | Pattern for registering our own tools (module SDK, registry, proposal store) as typed actions.                             |
| `.../04_confirmation_mode_example.py`, `32_configurable_security_policy.py`, `47_defense_in_depth_security.py` | Human-in-the-loop confirmation and risk policy hooks. Map to our approval service; never let the agent set its own policy. |
| `.../20_stuck_detector.py`, `50_async_cancellation.py`                                                         | Loop detection and kill switch / cancellation (spec §17).                                                                  |
| `examples/02_remote_agent_server/02_convo_with_docker_sandboxed_server.py`                                     | Agent runs in a container, not in the API process.                                                                         |
| `examples/03_github_workflows/01_basic_action/*`, `02_pr_review/*`                                             | Branch/PR and review-on-PR workflow shape.                                                                                 |
| `openhands-*/pyproject.toml`                                                                                   | Dependency closure and version pins.                                                                                       |

## Target integration point

Proposed `apps/expansion-lab` (Python worker, T5 sandbox engineering mode) behind our task queue; tools exposed only through our tool registry and Module SDK. Pin `openhands-sdk==1.67.0`, `openhands-tools==1.67.0`, `openhands-workspace==1.67.0`.

## Limitations and risks

- **Do not deploy the GitHub workflow as-is:** it downloads `agent_script.py` from `main` at run time and installs the SDK from `git+...@main`, with `contents: write`, `pull-requests: write`. Pin to the commit above, vendor the script, drop write scopes to a dedicated bot branch.
- Heavy dependency closure (litellm, fastmcp, browser-use in tools, lmnr telemetry). Disable telemetry; route LLM calls through our model gateway.
- Python 3.12+ service next to a TypeScript monorepo: separate runtime and image.
- Choose this or SWE-agent (F7-03) as the engine, not both (guide: avoid duplicate orchestration). Recommendation in `../README.md`.
