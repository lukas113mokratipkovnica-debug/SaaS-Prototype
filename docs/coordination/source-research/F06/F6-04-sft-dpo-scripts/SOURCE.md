# F6-04 SFT and DPO training scripts

- **Requirement (guide p.03, spec M3/M4):** supervised fine-tuning and preference-training entry points; validate dataset format, permissions and evaluation.
- **License:** Apache-2.0, no NOTICE file upstream. Notice: `../LICENSES/Apache-2.0-trl.txt`.
- **Pins and file provenance:** `FILES.md`. PyPI `trl` 1.20.0 (Python >= 3.11).

## What to take

| File                                       | Reuse                                                                               |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| `trl/scripts/sft.py`                       | SFT entry point (`SFTTrainer`, PEFT config, quantization config). Pairs with F6-03. |
| `trl/scripts/dpo.py`                       | DPO entry point (`DPOTrainer`). Spec M4: only with quality preference data.         |
| `trl/scripts/utils.py`, `_hf_argparser.py` | `ScriptArguments`, dataset mixture config, argument parsing.                        |
| `pyproject.toml`                           | Dependency closure and extras (`peft`, `quantization`, `vllm`).                     |

Dataset formats: SFT uses `messages` (conversational) or `prompt`/`completion`; DPO uses `prompt`, `chosen`, `rejected`. Validate against these before any run.

## Target integration point

Same Python training job as F6-03; the model factory chooses SFT or DPO per approved learning proposal.

## Limitations

- GRPO/RLOO/KTO/reward scripts left out (spec: RL only in a sandbox with deterministic reward; not in scope yet).
- `datasets` can download from the Hub; pin dataset revisions and block network in training jobs.
- Nothing was run.
