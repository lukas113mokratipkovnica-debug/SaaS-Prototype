# F08 source package: Mass Organization and Distributed Infrastructure (F8-01 to F8-12)

`[2026-12-09T22:30Z] [F08-SR-01] [FROM: RESEARCHER] [TO: ENGINEER] [READY_FOR_REVIEW] [branch f8, docs/coordination/source-research/F08/]`

- **Package ID:** F08-SR-01. Registry context: TASK-0028 (RESEARCHER deliveries). The registry was not edited by this delivery.
- **Requested by:** FOUNDER, 2026-12-09T21:57Z, "now F8" (translated from the Founder's message). Input: `SaaS_Prototype_F5_F8_Open_Source_Integration_Guide.pdf` (pages 05, 06, 07); spec v2 §12, §14, §26; `docs/research/upstream-registry.md`; F05 (F5-06 section B) and F07 (decision 2) deferrals.
- **Scope:** collected source only. Nothing implemented, installed, built or executed. Files read with `git show` at a pinned commit; no upstream script ran.
- **Branch:** `f8` created from `main` (`4d88938`; no `f8` branch existed).

## Layout

| Component                                         | Covers                                                                            | Main upstream                 | License       |
| ------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------- | ------------- |
| [F8-01](F8-01-bin-packing-mip/SOURCE.md)          | exact bin-packing / multiple-knapsack MIP                                         | google/or-tools               | Apache-2.0    |
| [F8-02](F8-02-cp-sat-placement/SOURCE.md)         | CP-SAT packing, spare-capacity slack, allowed-group (anti-affinity)               | google/or-tools               | Apache-2.0    |
| [F8-03](F8-03-scheduler-reference/SOURCE.md)      | kube-scheduler fit/score plugins, anti-affinity filter (**reference only**)       | kubernetes/kubernetes         | Apache-2.0    |
| [F8-04](F8-04-bin-packing-config/SOURCE.md)       | scheduler bin-packing config, zone spread, anti-affinity docs                     | kubernetes/website            | **CC-BY-4.0** |
| [F8-05](F8-05-batch-admission-quotas/SOURCE.md)   | Kueue queues, quotas, fair sharing, topology-aware admission                      | kubernetes-sigs/kueue         | Apache-2.0    |
| [F8-06](F8-06-queue-autoscaling/SOURCE.md)        | KEDA scalers (PostgreSQL, Redis Cluster Streams, NATS), HPA behaviour             | kedacore/keda-docs            | Apache-2.0    |
| [F8-07](F8-07-shared-inference/SOURCE.md)         | vLLM offline, multi-LoRA, prefix cache, Helm chart                                | vllm-project/vllm             | Apache-2.0    |
| [F8-08](F8-08-async-streaming/SOURCE.md)          | vLLM AsyncLLM delta streaming                                                     | vllm-project/vllm             | Apache-2.0    |
| F8-09                                             | Ray (guide supplementary): pinned only, see decision 3                            | ray-project/ray               | Apache-2.0    |
| [F8-10](F8-10-chaos-kubernetes/SOURCE.md)         | Chaos Mesh at v2.8.9 + restricted Helm values (deferred from F5)                  | chaos-mesh/chaos-mesh         | Apache-2.0    |
| [F8-11](F8-11-kubernetes-agent-sandbox/SOURCE.md) | OpenHands sandbox pool on Kubernetes, network policy (deferred from F7)           | kubernetes-sigs/agent-sandbox | Apache-2.0    |
| [F8-12](F8-12-kubernetes-canary/SOURCE.md)        | Argo Rollouts canary at v1.11.0 + background analysis + router (deferred from F7) | argoproj/argo-rollouts        | Apache-2.0    |

Each folder holds `SOURCE.md`, `FILES.md` (pinned URL, git blob id, SHA-256 per file) and `upstream/`. `LICENSES/` holds every collected upstream license (none has a NOTICE file). `SHA256SUMS` covers all collected files and licenses (`sha256sum -c SHA256SUMS` from this folder). `RELEASE-ASSETS.md` pins install manifests by URL and SHA-256 (not committed).

**Why `.txt`:** every upstream file has an extra `.txt` suffix so Prettier, ESLint, Vitest and `tsc -b` never touch third-party code.

## Pinned upstream (verified 2026-12-09 with `git clone --depth 1` + `git fetch` of the release tag; versions from git tags and PyPI JSON)

| Source                            | Ref                  | Commit                                     | Date       | License                                               | Release                         |
| --------------------------------- | -------------------- | ------------------------------------------ | ---------- | ----------------------------------------------------- | ------------------------------- |
| `google/or-tools`                 | branch `stable`      | `100f66e6242ab8bf8d32feb8f3bf086db66ae2b5` | 2026-09-17 | Apache-2.0                                            | v9.15; PyPI `ortools` 9.15.6755 |
| `kubernetes/kubernetes`           | tag                  | `f1f5c455cad34a306c94bf844cc68f5feb1ee861` | 2026-12-08 | Apache-2.0                                            | v1.37.4                         |
| `kubernetes/website`              | `main`               | `81c1bdff7c7b8331d03409611e70fb252e3aceff` | 2026-12-09 | CC-BY-4.0                                             | none (website)                  |
| `kubernetes-sigs/kueue`           | tag                  | `4a96ab96c2a68a43d735d70bf75d2d7f38f47b17` | 2026-11-30 | Apache-2.0                                            | v0.21.0                         |
| `kedacore/keda-docs`              | `main` (folder 2.21) | `c4ddb41d59ef8c768ca707df52e06adac4c4a7ed` | 2026-12-09 | Apache-2.0                                            | docs 2.21                       |
| `kedacore/keda`                   | tag                  | `43b5dfcd7a0a8a08e328b65667464986f60ee12c` | 2026-11-16 | Apache-2.0                                            | v2.21.1                         |
| `vllm-project/vllm`               | tag                  | `4cc0dd4cb95e7cbe783e2532778520cfda95b914` | 2026-12-07 | Apache-2.0                                            | v0.35.0; PyPI 0.35.0            |
| `ray-project/ray` (not collected) | tag                  | `57eb4449db0fd947ffd304817e4e063bcf7adeb3` | 2026-11-30 | Apache-2.0 (+ bundled third-party notices in LICENSE) | ray-2.61.0; PyPI 2.61.0         |
| `chaos-mesh/chaos-mesh`           | tag                  | `a41dfe73e55ecc3b141e452c71eb7a5bd26e387d` | 2026-11-28 | Apache-2.0                                            | v2.8.9                          |
| `kubernetes-sigs/agent-sandbox`   | tag                  | `6e91e34a435c820b91ca3130741d66e4a1c288ce` | 2026-12-02 | Apache-2.0                                            | v1.0.13; PyPI 1.0.13            |
| `argoproj/argo-rollouts`          | tag                  | `4087e5cf7861c002e65dbb9052658a0f9fde46a7` | 2026-12-08 | Apache-2.0                                            | v1.11.0                         |

Spec §14 also names two sources the guide omits. Pinned for reference, not collected:

| Source                        | Commit                                                  | License                 | Note                                               |
| ----------------------------- | ------------------------------------------------------- | ----------------------- | -------------------------------------------------- |
| `kubernetes-sigs/descheduler` | `7609212587c1c1d0c1f71de979ff8fbfcd896bbb` (2026-11-18) | Apache-2.0              | v0.37.0; rebalance after zone failback             |
| `kubernetes-sigs/karpenter`   | `73616288149ca520deb9275a786d92a13ddc12a8` (2026-12-04) | Apache-2.0 (has NOTICE) | v1.15.2; node autoscaling, cloud-provider specific |

## Findings that need a Founder decision

1. **Queue backend for autoscaling (guide vs repo).** Guide F8-06 links the KEDA **Redis Cluster Streams** scaler; `docs/ARCHITECTURE.md` says PostgreSQL covers queues and Valkey/NATS come only on measured need. Recommendation: KEDA **PostgreSQL** scaler on a read-only queue-depth view; Redis/NATS docs kept for later.
2. **Kubernetes adoption for F8 (from F7 decision 2).** F8-04/05/06/10/11/12 all need Kubernetes; spec §24 is Compose-first. Recommendation: one staging cluster (K3s or managed) with three labelled zones for F8 validation; keep Compose for local dev. Simulated zones are not availability evidence.
3. **Ray (guide supplementary).** `docs/research/upstream-registry.md` and `docs/INTEGRATIONS.md` mark Ray **rejected** ("no measured need"); the guide says "evaluate". Recommendation: keep rejected; pinned only. Revisit only if distributed Python training (F6) outgrows Kueue Jobs.
4. **OpenHands version mismatch (F8-11).** agent-sandbox v1.0.13 template uses `agent-server:1.44.1`; F07 pinned `openhands-sdk` 1.67.0. Pin both to one version.

## Unsafe upstream examples (must change before use)

- agent-sandbox README installs from `releases/latest`; template has gVisor `runtimeClassName` commented out; NetworkPolicy allows all public egress; `namespace: default` (F8-11).
- vLLM Helm chart: `image.tag: latest`, unauthenticated server on `0.0.0.0` (F8-07).
- Chaos Mesh Helm defaults: `clusterScoped: true`, privileged daemon, Docker socket (F8-10).
- KEDA docs: `namespace: default`, env passwords instead of `TriggerAuthentication` (F8-06).
- vLLM examples use Llama models (Llama Community License, not OSI); replace with F6-approved models (F8-07/08).

## Licenses

All code Apache-2.0. Only non-code item: Kubernetes website docs, **CC-BY-4.0** (commercial use allowed, attribution required) (F8-04). No non-commercial or copyleft license found.

## Not verified

- GitHub REST metadata (archived flag, advisories, release signatures): `api.github.com` refused from this session.
- No example, test, chart or manifest was run (needs Kubernetes, GPUs, LLM weights).
- PyPI publisher identity for `k8s-agent-sandbox`.

## Custom integration gap (ENGINEER builds this; no upstream fits)

From guide p.06 and spec §14: application-level logical agent organisation (agents are not pods), atomic reservations with lease TTL and fencing, tenant fairness and per-tenant concurrency, cross-zone primary/standby anti-affinity for logical tasks, admission control (queue, degrade, reject by SLO), budget constraints and approval for spend beyond budget, configurable 20:1 logical ratio, N-1 capacity calculation, scaling hysteresis/cooldown, failover and controlled failback. Do not fork the Kubernetes scheduler. Kueue serves batch admission, not interactive dispatch.

## Recommended assembly order

1. F8-01/02 + F8-03 (reference): deterministic best-fit placement in our scheduler; OR-Tools offline planner and N-1 what-if.
2. F8-06: KEDA PostgreSQL scaler for workers (after decision 1 and 2).
3. F8-07/08: vLLM behind the model gateway with per-tenant cache salt, pinned image, KEDA scaling.
4. F8-04 + F8-05: zone spread, anti-affinity, Kueue for batch jobs.
5. F8-11 + F8-12: Kubernetes sandbox pool (gVisor) and Argo canaries.
6. F8-10: zone-loss and partition game days in staging; record PASSED/FAILED evidence.
