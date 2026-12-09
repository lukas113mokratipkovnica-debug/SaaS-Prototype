# F06 source package: Self-Learning & AI Model Factory (F6-01 to F6-07)

`[2026-12-09T22:30Z] [F06-SR-01] [FROM: RESEARCHER] [TO: ENGINEER] [READY_FOR_REVIEW] [branch f6, docs/coordination/source-research/F06/]`

- **Package ID:** F06-SR-01. Registry context: TASK-0028 (RESEARCHER deliveries). The registry on `claude/coordination` was not edited by this delivery.
- **Requested by:** FOUNDER, 2026-12-09T21:44Z, "Kreni na f6". Input: `SaaS_Prototype_F5_F8_Open_Source_Integration_Guide.pdf` (pages 03 and 07); spec v2 §16 and "Own Model Development Factory".
- **Scope:** collected source only. Nothing here is implemented, installed, built or executed. Upstream files were read with `git show` at a pinned commit; no upstream script ran; no model weights downloaded.
- **Branch:** `f6` created from `main` (no `f6` branch existed).

## Layout

| Component                                          | Covers                                                                        | Main upstream                                           | License                           |
| -------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------- |
| [F6-01](F6-01-memory-store/SOURCE.md)              | namespaced memory store contract, in-memory fake, contract tests              | LangGraph.js store (TS), LangGraph Python               | MIT                               |
| [F6-02](F6-02-postgres-checkpoint-store/SOURCE.md) | PostgreSQL store + checkpoint schema, TTL, pgvector search, integration tests | `@langchain/langgraph-checkpoint-postgres`, Python twin | MIT                               |
| [F6-03](F6-03-lora-qlora-sft/SOURCE.md)            | LoRA/QLoRA SFT example, adapter config, dependencies                          | huggingface/peft `examples/sft`                         | Apache-2.0                        |
| [F6-04](F6-04-sft-dpo-scripts/SOURCE.md)           | SFT and DPO entry points, dataset formats                                     | huggingface/trl `trl/scripts`                           | Apache-2.0                        |
| [F6-05](F6-05-prompt-optimization/SOURCE.md)       | evaluation-driven prompt optimization, metrics, save/load for rollback        | stanfordnlp/dspy docs                                   | MIT                               |
| [F6-06](F6-06-forecasting/SOURCE.md)               | forecasting usage, covariates, anomaly flags, data preparation                | google-research/timesfm                                 | Apache-2.0 (code, weights <= 2.5) |
| [F6-07](F6-07-base-checkpoint/SOURCE.md)           | base checkpoint metadata (license, card, config)                              | Qwen3-4B-Base, Qwen3.5-4B-Base                          | Apache-2.0                        |

Each component folder holds `SOURCE.md` (what, why, where it goes, limits), `FILES.md` (pinned URL, git blob id, SHA-256 per file) and `upstream/` (the files). `LICENSES/` holds every upstream license (no upstream has a NOTICE file); `SHA256SUMS` covers all collected files and licenses (`sha256sum -c SHA256SUMS` from this folder).

**Why `.txt`:** every upstream file carries an extra `.txt` suffix so repository gates (Prettier, ESLint, Vitest, `tsc -b`) never touch third-party code. Drop it when copying into a real package.

## Pinned upstream (verified 2026-12-09 with `git clone --depth 1` + `git rev-parse HEAD`; HF API for models)

| Source                     | Commit / revision                          | Date (UTC) | License    | Release reference                                                         |
| -------------------------- | ------------------------------------------ | ---------- | ---------- | ------------------------------------------------------------------------- |
| `langchain-ai/langgraphjs` | `97b1400fbfa4a87c25db2b61b8c7658598d97fb3` | 2026-12-09 | MIT        | npm `@langchain/langgraph-checkpoint` 1.2.3, `-checkpoint-postgres` 1.2.0 |
| `langchain-ai/langgraph`   | `a4d4b8002334009a48d2f1246e552a5bc042eb91` | 2026-12-09 | MIT        | PyPI `langgraph-checkpoint` 4.3.2, `-checkpoint-postgres` 3.2.1           |
| `huggingface/peft`         | `30f98863b4e64e94651f9bd07734bff88ca47e72` | 2026-12-09 | Apache-2.0 | PyPI `peft` 0.22.0                                                        |
| `huggingface/trl`          | `5aed04a4d96154f093f459531f18331cd0fc1867` | 2026-12-09 | Apache-2.0 | PyPI `trl` 1.20.0                                                         |
| `stanfordnlp/dspy`         | `4b5fe7c313e503739e4375b325ffbf0d2d55ea67` | 2026-12-09 | MIT        | PyPI `dspy` 3.5.0                                                         |
| `google-research/timesfm`  | `918df02c9d366b2145bc5876135fa2131d3ed2a6` | 2026-11-13 | Apache-2.0 | PyPI `timesfm` 3.0.2                                                      |
| HF `Qwen/Qwen3-4B-Base`    | `906bfd4b4dc7f14ee4320094d8b41684abff8539` | 2025-07-26 | Apache-2.0 | model                                                                     |
| HF `Qwen/Qwen3.5-4B-Base`  | `1001bb4d826a52d1f399e183466143f4da7b741b` | 2026-04-23 | Apache-2.0 | model                                                                     |

## Findings that need a decision

1. **TimesFM 3.0 weights are non-commercial** (upstream README). Use 2.5 weights (Apache-2.0) only. Details in F6-06.
2. **Base model mismatch:** guide names Qwen3-4B-Base, spec v2 names Qwen3.5-4B(-Base). Both collected; recommendation in F6-07.
3. **peft example requirements are unpinned git HEAD installs** and `trust_remote_code=True` is hardcoded. Details in F6-03.

## Not verified

- GitHub REST metadata (archived flag, advisories): `gh api` / `api.github.com` refused from this session.
- No upstream test, training, optimization or forecast was run (needs GPU, PostgreSQL or LLM access).
- Compute requirements and evaluation quality of the base checkpoints.

## Custom integration gap (ENGINEER builds this; no upstream fits)

From the guide and spec §16: tenant-isolated memory with provenance, ACL, verification status, TTL and version per record; dataset registry with permission and lineage (dataset hashes); English-only evaluation sets and frozen holdouts; module-specific business rules; versioned learning proposals with Founder approval, canary and rollback; model and adapter registry (immutable revision, license hash, model card). Never train shared weights with unauthorized tenant data. Use approved GPU infrastructure for large downloads; report only evidenced training and inference results.

## Recommended assembly order

1. F6-01 + F6-02: `core/memory` port and PostgreSQL adapter with RLS, contract tests ported from LangGraph.js (TypeScript, no new runtime).
2. F6-06: forecasting baselines (statsforecast) first, then TimesFM 2.5 as a Python service, judged by chronological backtests.
3. F6-05: evaluation harness and prompt artifacts with rollback (M2, before any training).
4. F6-07: model registry entry and inference-only baseline (M0).
5. F6-03 + F6-04: training job only after an approved dataset and GPU budget exist (M3/M4).
