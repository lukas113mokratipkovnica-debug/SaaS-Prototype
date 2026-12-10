# Training plan for the-knowledge

Status: **plan only. Nothing was downloaded and nothing was trained.** Every step marked "needs approval" waits for the Founder.

## What "training" means in this bot today

1. **The intent classifier is the only model the bot fits itself.** It is a multinomial Naive Bayes classifier (`src/learning.ts`), fitted on demand per scope from `cic.intent_examples`. "Training" is `teach-intent` with labelled examples. It runs on CPU in milliseconds and works now. The importer ran the README example (4 training and 1 test example, synthetic): it works, but one test case proves nothing about quality.
2. **The generative model is not trained by the bot.** The default `qwen3:4b` is served by a separate model server (Ollama) and the README states that there is no neural fine-tuning. Fine-tuning it is new work, described below.

## There is no training data yet

The database holds no real interactions, only the importer's synthetic smoke test. A fine-tuning run cannot start before real, human-rated interactions exist. How many are needed is not known; a few hundred is a common lower bound for adapter tuning (an estimate, not measured here).

## Proposed first fine-tuning (needs approval at every step marked below)

**Goal.** Make a small local model reliably produce the bot's grounded answer format (claims with exact quotes from the supplied references), and measure the result with the bot's own validator.

**Base model (needs approval to download).** Records from the RESEARCHER dated 2026-12-09, not re-verified by the importer:

| Candidate                                                | Revision                                   | Licence    | Note                                                           |
| -------------------------------------------------------- | ------------------------------------------ | ---------- | -------------------------------------------------------------- |
| `Qwen/Qwen3-4B-Base`                                     | `906bfd4b4dc7f14ee4320094d8b41684abff8539` | Apache-2.0 | text only, 4.0 B parameters, context 32,768                    |
| `Qwen/Qwen3.5-4B-Base`                                   | `1001bb4d826a52d1f399e183466143f4da7b741b` | Apache-2.0 | multimodal, 4.66 B parameters; the specification prefers it    |

The Founder chooses one. The bot currently runs `qwen3:4b` from the Ollama library, which is most likely a post-trained model and not a base checkpoint (not verified here). Tuning a base checkpoint means the result must still be converted and served in Ollama, a step that has not been tested.

**Method.** QLoRA supervised fine-tuning with PEFT 0.22.0 and TRL 1.20.0 (PyPI versions from the RESEARCHER record; Python 3.11 or newer). Dataset format: conversational `messages`.

**Training data (once it exists).** From `cic.interactions` where `answer_status = 'answered'`, `rating = 'success'` and `assessment.verdict = 'supported'`: the input is the system prompt, the question and the references; the target is the claims JSON. Rules:

- one scope at a time; private scope data never goes into an adapter that other scopes use;
- only interactions a human rated, with the scope owner's explicit consent, after redaction of personal data and secrets;
- the holdout is split off before training; near-duplicates of training text are removed from it;
- the dataset gets a SHA-256 and the run records it.

**Code that does not exist yet.**

1. An `export-sft` command that writes the dataset above (TypeScript, in this bot).
2. A separate Python training job that runs with the network blocked and pinned dataset and model revisions.
3. An evaluation that compares the base model and the adapter on the holdout with `parseGrounded`: share of valid JSON, share of citations found verbatim, correct abstentions, share passing review. The adapter is accepted only if it is better and abstains no worse. A rejected adapter is a documented no-go and nothing changes.

**Compute.** This container has no GPU (0 devices), 4 CPUs, 15 GB RAM, about 59 GB free disk and no `torch`, so it cannot run the training. The weights are about 8 GB in bf16 (4.0 B parameters at 2 bytes each, arithmetic from the record above). A 4 B QLoRA run usually wants one GPU with 16 to 24 GB (an estimate, not measured). It needs approved GPU infrastructure.

**Commands, for an approved GPU host only. None of them was run.**

```text
python3.11 -m venv .venv && . .venv/bin/activate
pip install "peft==0.22.0" "trl==1.20.0" transformers accelerate datasets bitsandbytes   # pin every package before running

hf download Qwen/Qwen3-4B-Base --revision 906bfd4b4dc7f14ee4320094d8b41684abff8539 --local-dir ./base   # needs approval: about 8 GB

python trl/scripts/sft.py \
    --model_name_or_path ./base \
    --dataset_name <local dataset argument: verify against the pinned TRL> \
    --load_in_4bit --use_peft --lora_r 16 --lora_alpha 32 --lora_dropout 0.05 \
    --per_device_train_batch_size 1 --gradient_accumulation_steps 16 \
    --output_dir ./adapter-v1
```

The flags `--load_in_4bit`, `--use_peft`, `--lora_r`, `--lora_alpha`, `--lora_dropout`, `--per_device_train_batch_size`, `--gradient_accumulation_steps` and `--output_dir` come from the TRL documentation (main branch) and must be checked against the pinned 1.20.0 before use. The dataset argument could not be confirmed and is left open on purpose.

## What can be done now without approval

- Feed the intent classifier with real labelled examples (`teach-intent`) and evaluate it with a separate holdout. This is real training of the one model the bot fits itself.
- Build the `export-sft` command and the evaluation harness, tested on synthetic data.
- Collect real, rated interactions with a model provider, once the Founder enables one.

## Decisions for the Founder

1. Which base checkpoint (Qwen3-4B-Base or Qwen3.5-4B-Base), and may its weights be downloaded on approved GPU infrastructure?
2. Which GPU infrastructure, if any, may be used?
3. Whether the first goal is the intent classifier (possible now) or the generative model (needs data and a GPU).

## Base model decision (2026-12-10, Founder delegated the choice) (superseded below)

**First pick: `Qwen/Qwen3.5-4B-Base`, revision `1001bb4d826a52d1f399e183466143f4da7b741b`, Apache-2.0.**

Checked today through the Hugging Face API (metadata only, nothing downloaded): revision matches, not gated, licence apache-2.0, 4,659,865,088 parameters in safetensors.

Why:

- It is the repository's own-model base in `docs/INTEGRATIONS.md` (Qwen3.5-4B-Base first), so no second model family is introduced.
- The product is multilingual (English first, Spanish approved); the Qwen family covers both, a 135M model does not.
- The bot's job is narrow (answer only from supplied references, quote exactly, abstain), which a 4B model can learn with LoRA; a larger model is not needed to start.
- Apache-2.0 allows commercial use.

Costs and limits:

- The checkpoint is multimodal; only the text part is trained, the vision part stays unused.
- It is a base checkpoint, so supervised fine-tuning must also teach the chat and JSON answer format. The bot's current default `qwen3:4b` is a post-trained model.
- About 8 GB to download; QLoRA training needs a GPU (none here). Download and training still wait for the Founder's approval and a GPU decision.
- SmolLM2-135M stays a candidate only for a CPU smoke test of the pipeline, not for answers.

## Base model decision, final (2026-12-10, Founder)

The Founder chose a separate model family for the knowledge bot (Qwen stays with the other assistants).

**Chosen: `HuggingFaceTB/SmolLM3-3B-Base`, revision `d78a42f79198603e614095753484a04c10c2b940`, Apache-2.0.**

Checked through the Hugging Face API today (metadata only, nothing downloaded): not gated, licence apache-2.0, 3,075,098,624 parameters, languages en, fr, es, it, pt, zh, ar, ru.

- It is listed in `docs/INTEGRATIONS.md` (T2 conversation).
- It covers English and Spanish, as the product needs.
- 3B fits one GPU with QLoRA; about 6 GB of weights.
- It is a base checkpoint, so fine-tuning must also teach the chat and JSON answer format. The post-trained sibling `HuggingFaceTB/SmolLM3-3B` (revision `a07cc9a04f16550a088caea529712d1d335b0ac1`, same licence) is the fallback if the base needs too much data to follow the format.
- Download and training still wait for the Founder's approval and a GPU decision. Nothing has been downloaded.
