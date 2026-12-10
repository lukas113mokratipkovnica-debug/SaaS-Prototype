# CIC v0.3 — Central Intelligence Core

TypeScript / Node.js 22.16+ / PostgreSQL 17 + pgvector. Founder-operated CLI prototype, not a production multi-tenant API. Non-destructive upgrade of v0.2. All code and runtime messages are English.

## Setup

1. Install Node.js 22.16+ and Docker Compose v2.
2. Copy `.env.example` to `.env`. Replace the PostgreSQL password in both settings (URL-encode it in DATABASE_URL where necessary).
3. Run `docker compose up -d --wait`, `npm install`, `npm run cic -- init`.
4. Run `npm test` and `npm run typecheck`. For database tests provision a separate database with pgvector and set TEST_DATABASE_URL, then run `npm run test:integration`. Never point tests at production.

For an existing v0.1 or v0.2 database, back up first; use a PostgreSQL 17 image/server with pgvector installed and appropriate extension-creation privileges. Run init; the migrations create new tables and add interaction columns without dropping existing data. Migration and Docker image change have not been tested against a live server in the authoring environment.

## Initial knowledge

```sh
npm run cic -- import-jsonl example_knowledge.jsonl
npm run cic -- pending
npm run cic -- approve RECORD_UUID --reviewer Founder --note "Source checked"
npm run cic -- think "What is inventory forecasting?"
```
Replace RECORD_UUID with a returned pending ID. Repeat approval for each record you actually verify. Knowledge from imports and feedback is pending by default. `--scope shop_1` selects a private workspace for a trusted operator; omit for `global`. Global approved knowledge is visible to every workspace. Never place private customer information in global scope.

## Actual trainable local model

Multinomial Naive Bayes learns token frequencies and class priors from operator-labeled examples. It fits on demand, from PostgreSQL, separately per workspace. It classifies text; it does not generate language. It abstains for unseen vocabulary or fewer than two classes. Posterior estimates are not calibrated accuracy. Maximum 5,000 training and 5,000 holdout examples per scope; identical normalized text cannot appear twice in a scope. Near-duplicate contamination still requires manual checks.

```sh
npm run cic -- --scope demo teach-intent --text "invoice payment due" --label finance --split train
npm run cic -- --scope demo teach-intent --text "invoice balance" --label finance --split train
npm run cic -- --scope demo teach-intent --text "truck delivery route" --label logistics --split train
npm run cic -- --scope demo teach-intent --text "trailer delivery schedule" --label logistics --split train
npm run cic -- --scope demo teach-intent --text "invoice due" --label finance --split test
npm run cic -- --scope demo classify "invoice payment"
npm run cic -- --scope demo evaluate
```
Use more representative training and independent holdout data for meaningful evaluation. Intent is returned as metadata; it does not control privileged actions.

## Optional generative AI and semantic memory

Install Ollama separately, then `ollama pull qwen3:4b` and `ollama pull nomic-embed-text`. Set in `.env`:

```
CIC_PROVIDER=ollama
CIC_MODEL=qwen3:4b
CIC_EMBED_MODEL=nomic-embed-text
```

Run `npm run cic -- index --limit 20` repeatedly to index approved global records (or select a private scope). `think` retrieves approved records by full-text search plus exact cosine ranking with pgvector and merges rankings via reciprocal rank fusion. No approximate vector index yet; embedding spaces are separated by configured provider/model identity and vector dimension. Rebuild embeddings if underlying weights change. Model calls use bounded response lengths and request timeouts. Review is enabled by default and is another fallible model call, not independent fact checking. Use `--no-review` only if you explicitly accept reduced assurance and want to save one model call. The old `--review` flag remains accepted.

```sh
npm run cic -- think "How can I optimize inventory?" --review
npm run cic -- rate INTERACTION_UUID --outcome failure --lesson "Validate forecasts against actual demand."
npm run cic -- pending
```

Use the interactionId returned by think. Feedback is recorded once, transactionally, and produces a pending knowledge candidate; only a human review changes approved knowledge. Revocation excludes the record from both retrieval paths, but does not erase historical interaction logs. There is no autonomous internet research, self-modifying code, or neural fine-tuning.

For OpenAI-compatible endpoints (including providers offering compatible chat/completions), set `CIC_PROVIDER=openai-compatible`, `CIC_API_BASE` to the HTTPS API base including `/v1` where required, `CIC_API_KEY`, `CIC_MODEL`, and explicitly `CIC_ALLOW_REMOTE=yes`. Embeddings optional; check provider support. Remote use can disclose questions, source material and responses to a provider, and can incur charges. Private scopes additionally require `CIC_ALLOW_PRIVATE_REMOTE=yes`; global questions can still be confidential. Do not enable without authorization and data handling review. The previous `ask` command remains a legacy local-only interface; use `think` for the new features.

## v0.3: evidence-grounded reasoning and active learning

`think` selects relevant passages from approved records, including content beyond the first 3,000 characters, rather than blindly truncating each document. The provider must generate structured claims with exact quotations and reference IDs. The engine validates each quote against the provided passage. If the output is malformed, fabricated, insufficient, or rejected by the default review pass, the answer is withheld. A genuine quote does not prove that the claim follows from it, and the same model reviewing its own output is not independent verification. Some smaller models may struggle to produce the required JSON. `ask` is a legacy interface without these checks; prefer `think`.

The answer includes `status`, `claims`, `assessment`, `sources`, and retrieval mode. Provider failures return a safe error instead of generated claims. The interaction log stores structured claims and assessment. The new `knowledge_gaps` table groups equivalent questions by normalized text, counts recurring failures, and prioritizes gaps by frequency. Negative feedback also creates or reopens a gap. Model outages are excluded from automatic knowledge-gap creation. These are learning tasks for the operator, not autonomous fact acquisition.

```sh
npm run cic -- --scope demo think "How do I forecast demand?"
npm run cic -- --scope demo gaps
npm run cic -- --scope demo learn --topic Inventory --content "Verified knowledge here" --source "Source reference" --license Internal
npm run cic -- --scope demo approve RECORD_UUID --reviewer Founder --note "Source checked"
npm run cic -- --scope demo resolve-gap GAP_KEY --record RECORD_UUID
npm run cic -- --scope demo think "How do I forecast demand?"
```

Replace placeholder keys and IDs with actual CLI results. A gap can be closed only using approved knowledge visible to its scope. Closure is an operator action, not proof the knowledge answers the question. A subsequent failed answer reopens it. Feedback remains pending until explicitly approved.

Intent classification now provides conservative `selection` metadata: it abstains below a top score of 0.65 or a margin of 0.15 over the second label. `evaluate` also reports accepted-case accuracy and coverage; these heuristic thresholds are not calibrated and should be validated on representative data. Intent selection does not execute actions.

## Security and operations

The CLI is for a trusted Founder, not an authenticated tenant service. Scope filtering is not database-enforced isolation or authentication. A local operator can select any scope. Production requires RLS, restricted roles, authentication, authorization, privacy/retention policies, quota and rate limits, secure secret storage, encrypted backups and adversarial prompt-injection testing. No secrets in knowledge or training datasets. No production deployment by this starter. PostgreSQL interaction records contain full questions and answers. Treat them as confidential. Semantic retrieval filters out cosine distances above 0.65 and falls back to lexical retrieval if an embedding request fails. The threshold is a heuristic, not evidence verification, and may exclude useful results. No source download or bundled LLM weights. Use licensed training data only.

## Reference documentation

- https://github.com/pgvector/pgvector
- https://docs.ollama.com/api/chat
- https://docs.ollama.com/api/embed

## Validation

See TEST_RESULTS.txt. All 39 dependency-free unit tests passed, including 16 added tests. Core modules and their unit tests passed strict TypeScript checking using locally available Node types. Full project typecheck and integration tests could not run successfully without npm dependencies and a live database. No live model-server calls or production readiness claim.
