# F7-02 Agent sandbox integration

- **Requirement (guide p.04, spec §17 sandbox):** run each agent session in an ephemeral, isolated pod with its own identity, no production credentials, deny-by-default egress.
- **Upstream:** OpenHands/software-agent-sdk @ `f2cdcb011a73e99bf61494351587eed4c844048e`, `openhands-workspace` extra `agent-sandbox` (`k8s-agent-sandbox>=0.5.0`, PyPI latest 1.0.13). Controller: [kubernetes-sigs/agent-sandbox](https://github.com/kubernetes-sigs/agent-sandbox) @ `90768ca427cb0e1b97f84b0dbd67378949ceda53` (Apache-2.0; not collected, install from its release).
- **License:** MIT. `../LICENSES/MIT-software-agent-sdk.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                                                           | Reuse                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent_sandbox/README.md`, `TESTING.md`                                                                        | Setup: `SandboxTemplate` + `SandboxWarmPool`, claim per conversation, pause/resume.                                                            |
| `agent_sandbox/workspace.py`, `__init__.py`                                                                    | `AgentSandboxWorkspace(RemoteWorkspace)` interface (`warmpool`, `namespace`, `execute_command`). Use the package; read for the interface only. |
| `agent_sandbox/deploy/sandboxtemplate.yaml`, `sandboxwarmpool.yaml`                                            | Starting manifests. Enable `runtimeClassName: gvisor` (commented out upstream).                                                                |
| `agent_sandbox/testing/smoke_test.py`, `examples/02_remote_agent_server/17_convo_with_agent_sandbox_server.py` | Smoke test and end-to-end usage.                                                                                                               |

## Target integration point

Proposed `infra/k8s/expansion-sandbox/` (separate namespace and node pool) plus proposed `apps/expansion-lab` workspace adapter.

## Limitations and risks

- Guide: inspect setup and interfaces only; do not copy isolation internals.
- Upstream template pins image `ghcr.io/openhands/agent-server:1.42.1-python` while the SDK is 1.67.0: version skew. Pin a matching agent-server image by digest.
- Manifests ship without NetworkPolicy, resource quotas or gVisor; we must add egress allowlist, CPU/RAM/disk/runtime limits and a dedicated ServiceAccount with no secrets.
- Requires Kubernetes. Spec says Compose first; for F7 a local Docker/gVisor workspace (F7-05) may come before Kubernetes.
