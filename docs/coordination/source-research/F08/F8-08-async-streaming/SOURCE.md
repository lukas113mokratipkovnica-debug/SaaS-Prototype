# F8-08 Async inference streaming (vLLM AsyncLLM)

- **Requirement (guide p.06 F8-08):** async inference and streaming; validate backpressure, cancellation and tenant separation.
- **Upstream:** [vllm-project/vllm](https://github.com/vllm-project/vllm) tag `v0.35.0` @ `4cc0dd4cb95e7cbe783e2532778520cfda95b914`.
- **License:** Apache-2.0. `../LICENSES/Apache-2.0-vllm.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                         | Reuse                                                                                                                |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `examples/deployment/async_llm_streaming.py` | Guide file. `AsyncLLM.from_engine_args`, `RequestOutputKind.DELTA` streaming loop, `engine.shutdown()` in `finally`. |

## Target integration point

Only if we run an in-process Python inference worker. Default path: gateway streams from the vLLM OpenAI server (F8-07) over SSE, which already supports client disconnect → request abort.

## Limitations

- Example has no cancellation, timeout, or concurrency limit; add `engine.abort(request_id)` on client disconnect and a per-tenant semaphore (ENGINEER).
- Example model `meta-llama/Llama-3.2-1B-Instruct` (Llama Community License); replace.
- AsyncLLM is a V1-engine internal API; may change between minor releases.
