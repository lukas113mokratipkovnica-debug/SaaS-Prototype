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

## Source data

- `english_frequency_list.txt`: 53,373 unique lowercase English words, tab separated with an occurrence count, most frequent first. Written by another session of the Founder's, so it is our own data (Founder confirmation, 2026-12-10). SHA-256 `31a718cfc68bc841cc1d4929144665f356f08c084c42df4d24b91be47cd8584e`.
- It is a word list, not a tokenizer vocabulary. It is used (1) as a measuring aid once a base model is chosen: tokenize each word and record `base_pieces`; propose a new token only for words that split badly; (2) in the bot's search and classifier side. It is not added wholesale as new tokens.
