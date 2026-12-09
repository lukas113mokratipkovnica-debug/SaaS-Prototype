# F6-03 LoRA/QLoRA SFT example

- **Requirement (guide p.03, spec M3):** minimal training example, adapter configuration and dependency requirements for LoRA/QLoRA.
- **License:** Apache-2.0, no NOTICE file upstream. Notice: `../LICENSES/Apache-2.0-peft.txt`.
- **Pins and file provenance:** `FILES.md`. PyPI `peft` 0.22.0 (Python >= 3.11).

## What to take

| File                                                                              | Reuse                                                                                                                                                       |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peft/examples/sft/train.py`, `utils.py`                                          | Entry point: model + LoRA config (`lora_r`, `lora_alpha`, `lora_dropout`, `lora_target_modules`), 4-bit quantization flags, dataset loading, chat template. |
| `run_peft.sh`                                                                     | Single-GPU QLoRA command line (the minimal example).                                                                                                        |
| `run_peft_qlora_fsdp.sh`, `run_peft_qlora_deepspeed_stage3.sh`, `configs/*qlora*` | Multi-GPU QLoRA variants, only if approved GPU infrastructure exists.                                                                                       |
| `requirements.txt`, `../../setup.py`                                              | Dependency closure (transformers, accelerate, datasets, bitsandbytes, trl, peft).                                                                           |

## Target integration point

A separate Python training job (not in the TypeScript runtime), driven by the F6 model registry: one adapter per tenant/workspace scope, inputs are approved dataset hashes, outputs are versioned adapters with model card and eval report.

## Limitations

- Requires GPU; nothing was run. `run_unsloth_peft.sh` and GPTQ variants were left out.
- Example datasets are public HF datasets; replace with approved, provenance-tracked data only.
- `utils.py` hardcodes `trust_remote_code=True`; set it false when porting.
- `requirements.txt` is unpinned and installs transformers, accelerate, peft and trl from git HEAD plus unsloth, wandb and others. Do not use as is; pin released versions (peft 0.22.0, trl 1.20.0) and drop unused packages.
