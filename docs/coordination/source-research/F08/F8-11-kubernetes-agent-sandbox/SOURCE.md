# F8-11 Kubernetes sandbox pool for OpenHands (from F07 decision 2)

- **Requirement (F07 package decision 2 and F7-02, spec §17 sandbox):** move the OpenHands agent sandbox from Docker+gVisor (F7) to Kubernetes in F8.
- **Upstream:** [kubernetes-sigs/agent-sandbox](https://github.com/kubernetes-sigs/agent-sandbox) tag `v1.0.13` @ `6e91e34a435c820b91ca3130741d66e4a1c288ce` (2026-12-02). PyPI `k8s-agent-sandbox` 1.0.13 (same version F07 pinned as dependency).
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-agent-sandbox.txt`.
- **Install pin:** `../RELEASE-ASSETS.md` (`sandbox-with-extensions.yaml` v1.0.13, SHA-256 recorded, not committed).
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                           | Reuse                                                                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `README.md`                                                                    | Install (CRDs + controller + extensions), K8s ≥1.25 (Gateway router ≥1.31).                 |
| `clients/integrations/openhands/README.md`                                     | OpenHands `AgentSandboxWorkspace` wiring, session key, router auth.                         |
| `clients/integrations/openhands/configs/agent-server-template.yaml`            | `SandboxTemplate`: readiness probe, resource limits, session-key secret.                    |
| `clients/integrations/openhands/configs/agent-server-warmpool.yaml`            | `SandboxWarmPool` for fast session start.                                                   |
| `examples/agent-sandbox-rl-network-policy/manifests/fleet-network-policy.yaml` | Default-deny NetworkPolicy; DNS only + public egress excluding private and metadata ranges. |

## Required changes (unsafe upstream examples)

- README installs from `releases/latest`: use the pinned v1.0.13 asset and checksum.
- `runtimeClassName: gvisor` is **commented out** in the template: must be enabled (agents run model-generated code).
- `namespace: default` → dedicated sandbox namespace with ResourceQuota and LimitRange.
- Network policy allows **any public internet** egress; replace with our egress allowlist (package registries via proxy only).
- One shared session key per pool; rotate via pool rollout; never reuse across tenants.

## Version conflict

Template image `ghcr.io/openhands/agent-server:1.44.1-python`, but F07 pinned `openhands-sdk` 1.67.0. The SDK and agent-server must match: pin the agent-server image to the SDK version chosen in F7 (by digest).

## Limitations

- Not run. gVisor RuntimeClass must be installed on sandbox nodes.
