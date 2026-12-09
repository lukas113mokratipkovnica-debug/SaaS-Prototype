# F8-07 Shared inference (vLLM)

- **Requirement (guide p.06 F8-07, spec §12 "production vLLM/SGLang by benchmark"):** minimal shared-inference examples; benchmark capacity, isolation and cost.
- **Upstream:** [vllm-project/vllm](https://github.com/vllm-project/vllm) tag `v0.35.0` @ `4cc0dd4cb95e7cbe783e2532778520cfda95b914` (2026-12-07). PyPI `vllm` 0.35.0 (Apache-2.0). Guide links `main`; pinned to the release.
- **License:** Apache-2.0, no NOTICE. `../LICENSES/Apache-2.0-vllm.txt`. Files carry SPDX headers.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                                              | Reuse                                                                                                                                                |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `examples/basic/offline_inference/README.md`, `basic.py`, `chat.py`                               | Guide files. Minimal `LLM` + `SamplingParams` usage; benchmark harness starting point.                                                               |
| `examples/features/lora/multilora_offline.py`                                                     | One base model, many LoRA adapters (`enable_lora`, `max_loras`). Pattern for shared base + per-tenant/per-module adapters from the F6 Model Factory. |
| `examples/features/automatic_prefix_caching/automatic_prefix_caching_offline.py`                  | Prefix cache reuse for shared system prompts. Tenant data must not share cached prefixes across tenants (see limitations).                           |
| `examples/deployment/chart-helm/` (Chart, README, values, deployment, hpa, PDB, service, helpers) | Kubernetes deployment of the OpenAI-compatible server behind our model gateway.                                                                      |

## Target integration point

Model gateway adapter (spec §12) calls a vLLM OpenAI-compatible endpoint; `infra/k8s/inference/` Helm values adapted from the chart. Gateway enforces tenant, budget, timeout and cancellation; vLLM is an untrusted-input backend.

## Limitations

- **Unsafe defaults in the chart:** `image.tag: "latest"` (must pin a digest), server binds `0.0.0.0` without API key (must stay cluster-internal behind NetworkPolicy), CPU-based HPA (use KEDA on queue/tokens, F8-06).
- **Example models:** Llama 3.x examples are under the Llama Community License (not OSI, use restrictions). Use only models already approved in F6.
- Prefix caching shares KV blocks across requests; set a per-tenant `cache_salt` (field present in the v0.35 OpenAI chat/completion request protocol, checked by grep) from the gateway, or use separate instances for strict isolation. Behaviour not tested.
- Needs GPU; no example run.
