# F07 source package: Self-Expanding Engine (F7-01 to F7-06)

`[2026-12-09T22:30Z] [F07-SR-01] [FROM: RESEARCHER] [TO: ENGINEER] [READY_FOR_REVIEW] [branch f7, docs/coordination/source-research/F07/]`

- **Package ID:** F07-SR-01. Registry context: TASK-0028 (RESEARCHER deliveries). The registry was not edited by this delivery.
- **Requested by:** FOUNDER, 2026-12-09T21:50Z, "F7". Input: `SaaS_Prototype_F5_F8_Open_Source_Integration_Guide.pdf` (pages 04 and 07); spec v2 §17; `docs/research/upstream-registry.md`.
- **Scope:** collected source only. Nothing implemented, installed, built or executed. Files read with `git show` at a pinned commit; no upstream script ran.
- **Branch:** `f7` created from `main` (`4d88938`; no `f7` branch existed).

## Layout

| Component                                    | Covers                                                                                                    | Main upstream                                 | License    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------- |
| [F7-01](F7-01-agent-sdk/SOURCE.md)           | agent SDK, custom tools, confirmation/security policy, stuck detection, cancellation, GitHub PR workflows | OpenHands/software-agent-sdk                  | MIT        |
| [F7-02](F7-02-agent-sandbox/SOURCE.md)       | per-session Kubernetes sandbox pod, warm pool, manifests                                                  | OpenHands `openhands-workspace` agent_sandbox | MIT        |
| [F7-03](F7-03-coding-agent-loop/SOURCE.md)   | coding loop, requery, bounded retries, cost budget, reviewer                                              | SWE-agent/SWE-agent                           | MIT        |
| [F7-04](F7-04-coding-agent-config/SOURCE.md) | agent templates, tool env, review-on-submit                                                               | SWE-agent `config/default.yaml`               | MIT        |
| [F7-05](F7-05-isolated-execution/SOURCE.md)  | gVisor SandboxExec examples (Python, Go)                                                                  | google/gvisor                                 | Apache-2.0 |
| [F7-06](F7-06-canary-rollout/SOURCE.md)      | canary steps, manual pause, analysis-gated rollback                                                       | argoproj/argo-rollouts                        | Apache-2.0 |

Each folder holds `SOURCE.md` (what, why, where, limits), `FILES.md` (pinned URL, git blob id, SHA-256 per file) and `upstream/`. `LICENSES/` holds every upstream license (none of the four upstreams has a NOTICE file; gVisor AUTHORS included). `SHA256SUMS` covers all collected files and licenses (`sha256sum -c SHA256SUMS` from this folder).

**Why `.txt`:** every upstream file has an extra `.txt` suffix so Prettier, ESLint, Vitest and `tsc -b` never touch third-party code. Drop it when copying into a real package.

## Pinned upstream (verified 2026-12-09 with `git clone --depth 1` + `git rev-parse HEAD`; versions from PyPI JSON and git tags)

| Source                                                      | Commit                                     | Date (UTC) | License    | Release reference                                 |
| ----------------------------------------------------------- | ------------------------------------------ | ---------- | ---------- | ------------------------------------------------- |
| `OpenHands/software-agent-sdk`                              | `f2cdcb011a73e99bf61494351587eed4c844048e` | 2026-12-09 | MIT        | PyPI `openhands-sdk`/`-tools`/`-workspace` 1.67.0 |
| `SWE-agent/SWE-agent`                                       | `3ea751c087f32b16e039a2233dd6eefecef325d5` | 2026-07-16 | MIT        | tag v1.1.0; `swe-rex` 1.4.0                       |
| `google/gvisor`                                             | `526f568d7fc37f825d4aa02cacc6bf6f49305f2a` | 2026-12-09 | Apache-2.0 | PyPI `gvisor` 2026.12.8.0                         |
| `argoproj/argo-rollouts`                                    | `a625c4e7d069c9feea1797b0c76ee7436fef01a5` | 2026-12-09 | Apache-2.0 | v1.11.0                                           |
| `kubernetes-sigs/agent-sandbox` (dependency, not collected) | `90768ca427cb0e1b97f84b0dbd67378949ceda53` | 2026-12-09 | Apache-2.0 | PyPI `k8s-agent-sandbox` 1.0.13                   |

Spec §17 also names two sources the guide omits. Pinned for reference, not collected:

| Source                            | Commit                                                  | License                 | Note                                                                              |
| --------------------------------- | ------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------- |
| `Aider-AI/aider`                  | `5dc9490bb35f9729ef2c95d00a19ccd30c26339c` (2026-05-22) | Apache-2.0              | PyPI `aider-chat` 0.86.2; alternative coding agent, not needed if F7-01 is chosen |
| `firecracker-microvm/firecracker` | `cc139d86ca393bedd57760e34ee97fa281a5ecae` (2026-12-09) | Apache-2.0 (has NOTICE) | microVM alternative to gVisor; needs KVM hosts                                    |

## Findings that need a decision

1. **One agent engine (guide).** Recommendation: OpenHands SDK (F7-01/02) as the engine, SWE-agent (F7-03/04) as reference only for retry/review logic. OpenHands is active, MIT, typed SDK with sandboxed remote workspace; SWE-agent is slowing and is a research harness.
2. **Kubernetes vs Compose-first (spec §24).** F7-02 and F7-06 need Kubernetes. Option: F7 starts with Docker + gVisor `runsc` (F7-05) and feature-flag canaries; Kubernetes sandbox and Argo Rollouts come with F8.
3. **Unpinned upstream workflow (F7-01).** The OpenHands GitHub workflow example fetches code from `main` at run time with write permissions. Must be pinned and vendored before any use.

No non-commercial or copyleft license found. No guide/spec license conflict.

## Not verified

- GitHub REST metadata (archived flag, advisories): `api.github.com` refused from this session.
- No upstream example, test or container was run (needs LLM keys, Kubernetes, `runsc`).
- PyPI publisher identity for `gvisor` and `k8s-agent-sandbox`.

## Custom integration gap (ENGINEER builds this; no upstream fits)

From guide p.04 and spec §17: opportunity detection (signal dedup and clustering), build-vs-buy and proposal records, Module SDK contracts for candidates, sandbox permissions and egress allowlist, independent regression/negative tests, diff review, SBOM and signed artifacts, Founder approvals, change and cost budgets, kill switch, release candidates. Treat source and agent output as untrusted. No production credentials, unrestricted network or automatic main integration.

## Recommended assembly order

1. F7-05: sandbox runner on gVisor (`runsc`, network `none`), used for all candidate builds/tests.
2. F7-01 + F7-04: expansion job with OpenHands SDK inside the sandbox; profile, budgets and kill switch stored server-side.
3. F7-03: bounded retry and independent reviewer gate in our job state machine.
4. Proposal/PR flow on an isolated branch; human approval before merge.
5. F7-06 + F7-02: canary release and Kubernetes sandbox pool when the platform moves to Kubernetes (F8).
