# F8-10 Chaos Mesh on Kubernetes (deferred from F5-06)

- **Requirement (F05 package F5-06 section B, spec §26 chaos/recovery incl. zone failure, guide p.06 validation):** failure injection on Kubernetes in a non-production namespace.
- **Upstream:** [chaos-mesh/chaos-mesh](https://github.com/chaos-mesh/chaos-mesh) tag `v2.8.9` @ `a41dfe73e55ecc3b141e452c71eb7a5bd26e387d` (2026-11-28).
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-chaos-mesh.txt`.
- **Pins and file provenance:** `FILES.md`.

## Relation to F05

F05 collected the same 17 examples from `master` @ `17b3ff69`. Checked here: every one has an **identical git blob at tag v2.8.9**, so the F05 copies are valid for v2.8.9. This package re-pins them to the release tag and adds `helm/chaos-mesh/values.yaml` for a restricted install.

## What to take

| File                                                                               | Fault / use                                                          |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `network-partition-example.yaml`                                                   | Zone partition (select pods by `topology.kubernetes.io/zone` label). |
| `pod-kill-example.yaml`, `pod-failure-example.yaml`, `container-kill-example.yaml` | Worker crash; zone loss = kill all pods with one zone label.         |
| `network-delay/loss-example.yaml`, `dns-chaos-example.yaml`                        | Degraded links, provider outage.                                     |
| `io-delay/errno-example.yaml`, `time-chaos-example.yaml`                           | Slow disk, clock skew (leases must use DB time).                     |
| `burn-cpu.yaml`, `cause-pod-oom.yaml`                                              | Resource pressure → `degraded`.                                      |
| `schedule-podchaos.yaml`, `statuscheck-example.yaml`, `workflow/*.yaml`            | Game days that abort on failed status check.                         |
| `helm/chaos-mesh/values.yaml`                                                      | Install values.                                                      |

## Required install changes (unsafe upstream defaults)

- `clusterScoped: true` → set `false` with `controllerManager.targetNamespace` = test namespace, `enableFilterNamespace: true`.
- `chaosDaemon.privileged: true` is required by Chaos Mesh; allowed only on a dedicated staging cluster or node pool, never shared/production.
- `chaosDaemon.runtime: docker` / `/var/run/docker.sock` → `containerd` and `/run/containerd/containerd.sock`.
- Enable dashboard auth or disable the dashboard.

## Limitations

- Simulated zones on one cluster are not availability evidence (guide p.06, spec §14).
- Not run (no Kubernetes in this session).
