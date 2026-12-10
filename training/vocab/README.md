# Vocabulary work (Phase 2)

Status: structure only. No tokens, terms or rules have been agreed yet.

Files:

- `special_tokens.json`: special tokens to add to the base tokenizer. One entry per token: exact `token` string, `role`, `rationale`. Empty until the Founder supplies the first set.
- `domain_terms.tsv`: domain terms, one per row: `term`, `kind` (word, phrase, abbreviation), `source`, `status` (proposed, approved, rejected). Empty until supplied.
- `normalization.md`: normalization rules (case, Unicode form, whitespace, punctuation, numbers). Empty until agreed.
- `splitting.md`: word and sub-word splitting rules and how a new term is checked against the base tokenizer. Empty until agreed.

Rules that hold from the start:

- English only (repository rule). Token names and terms are written exactly as agreed, never reformatted.
- A new token adds an embedding row that the base model has never trained. It is only useful after fine-tuning that updates the embedding and output layers, so every addition is recorded together with its cost (extra parameters, extra memory).
- A term that the base tokenizer already splits into few, stable pieces does not need a new token. The check is: tokenize it, count the pieces, record the result in `domain_terms.tsv`.
- Nothing here is downloaded or run until the base model is chosen (`TRAINING_PLAN.md`, open decisions).
