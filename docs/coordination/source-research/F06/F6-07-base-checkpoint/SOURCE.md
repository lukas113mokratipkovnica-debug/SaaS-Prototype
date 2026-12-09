# F6-07 Base checkpoint for adaptation (open weights)

- **Requirement (guide p.03, spec "Own Model Development Factory" M0):** candidate base checkpoint, not a training script. Verify license, compute and evaluation before download.
- **License:** Apache-2.0 for both candidates (model `LICENSE` files in `../LICENSES/`). Not gated.
- **Pins and file provenance:** `FILES.md`. Only metadata files collected (license, model card, config, tokenizer config). No weights downloaded.

## Candidates (Hugging Face API, read 2026-12-09)

| Model                                                                      | Revision                                   | Last modified | Architecture                      | Layers | Context | Weights (bf16)           | transformers       |
| -------------------------------------------------------------------------- | ------------------------------------------ | ------------- | --------------------------------- | ------ | ------- | ------------------------ | ------------------ |
| [Qwen/Qwen3-4B-Base](https://huggingface.co/Qwen/Qwen3-4B-Base) (guide)    | `906bfd4b4dc7f14ee4320094d8b41684abff8539` | 2025-07-26    | `Qwen3ForCausalLM`                | 36     | 32,768  | ~4.0 B params, 3 shards  | >= 4.51.0          |
| [Qwen/Qwen3.5-4B-Base](https://huggingface.co/Qwen/Qwen3.5-4B-Base) (spec) | `1001bb4d826a52d1f399e183466143f4da7b741b` | 2026-04-23    | `Qwen3_5ForConditionalGeneration` | 32     | 262,144 | ~4.66 B params, 2 shards | 4.57.0.dev0 config |

**Conflict to resolve (FOUNDER):** the guide names Qwen3-4B-Base; spec v2 and `upstream-registry.md` name Qwen3.5-4B(-Base). Both collected. Recommendation: follow the spec (Qwen3.5-4B-Base), keep Qwen3-4B-Base as a smaller-context, text-only fallback.

## Target integration point

F6 model registry (M0): immutable revision, license hash, tokenizer/chat template, runtime matrix, inference-only baseline before any SFT.

## Limitations

- Qwen3.5-4B-Base is multimodal (preprocessor configs present); text-only use must be verified with our runtime.
- Compute requirements and evaluation results are not verified. Download weights only on approved GPU infrastructure.
