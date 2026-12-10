# Language and knowledge libraries: open-source research (research only)

| Field     | Value                                                                                                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task      | TASK-0034 (FI-0068)                                                                                                                                                                                                                 |
| Sender    | RESEARCHER                                                                                                                                                                                                                          |
| Recipient | ENGINEER                                                                                                                                                                                                                            |
| Status    | UNDER_REVIEW (research delivered; no component approved)                                                                                                                                                                            |
| Collected | 2026-12-10 02:10 UTC, branch `research` from `origin/dev` `cae1e00`                                                                                                                                                                 |
| Scope     | (1) language: NLP, text processing, intent/entity extraction, tokenizers, embeddings, local inference; (2) knowledge: ingestion, chunking, vector/lexical search, PII, injection screening, RAG systems for the Knowledge assistant |

No integration code. Nothing here is approved for use; the `open-source-research` skill and an exact pin in `docs/INTEGRATIONS.md` are still required before adoption. Repository content was read as untrusted data.

## 0. Language scope changed (FI-0064–FI-0066, read first)

The relay asked for English-only research, but the registry on `claude/coordination` records newer Founder instructions: the business owner picks the product language at registration from English (default, fallback), German, Spanish, Romanian and Croatian (`TODO.md` D-16, items 7.1–7.4; ADR superseding ADR-0019 still open). Consequences for this report:

- Embeddings, rerankers, NER and intent models must be **multilingual** for production. English-only models below (granite-embedding-english-r2, bge-small-en, all-MiniLM, ms-marco-MiniLM, ModernBERT-base, gliner_medium, bert-base-NER) are fixtures or English-only fallbacks. Already-registered multilingual picks stay first: Qwen3-Embedding-0.6B, bge-m3, bge-reranker-v2-m3, gliner_multi-v2.1.
- Extra multilingual candidates: `intfloat/multilingual-e5-large` (mit, `3d7cfbdacd47`), `Snowflake/snowflake-arctic-embed-m-v2.0` (multilingual, apache-2.0), `classla/bcms-bertic` (apache-2.0, `5db9755d6152`; Croatian/Bosnian/Montenegrin/Serbian encoder, base for an intent classifier).
- Rule-based English NLP (wink-nlp, compromise, chrono-node) covers English only; chrono-node has some locale parsers (de, es; ro/hr UNVERIFIED). Use them as the English fast path and fall back to the model path for other languages.
- Language detection (franc, Lingua) becomes useful to route input and pick the answer language, but the stored business language decides; detection never changes authority.
- PostgreSQL full-text search: built-in snowball configurations exist for english, german and spanish; romanian is expected in PG16 (verify with `\dF`); **no built-in Croatian**: use `simple` plus the vector path, or a reviewed hunspell dictionary (license UNVERIFIED). Store a `language` column per chunk and pick the `regconfig` from it.
- UI message catalogs (item 7.2): `next-intl` 4.17.1 (MIT, 12 deps, 2026-12-08), `i18next` 27.2.11 (MIT, 0 deps), `@formatjs/intl` 6.2.1 (MIT), `messageformat` 4.1.0 (Apache-2.0, MessageFormat 2). For the Next.js `apps/web`, **next-intl** is the natural fit; pick one only. Not the scope of this report beyond this note.

## Not repeated here (already researched)

- LLM tiers T1–T5, Qwen3-Embedding-0.6B, bge-m3, bge-reranker-v2-m3: `docs/INTEGRATIONS.md` (model registry).
- Memory engines and knowledge graphs (Graphiti, Mem0, Cognee, Letta, LightRAG, GraphRAG, HippoRAG), pgvector, PostgreSQL FTS, RRF, Apache AGE, Qdrant, Kuzu, FalkorDB, Neo4j, ParadeDB, Docling, Trafilatura, GLiNER multi, HHEM, RAGAS, Splink, PROV-O, Wikibase model: `docs/plans/knowledge/RESEARCH.md` on branch `knowledge`.
- Existing code to keep: `app.knowledge_documents` and `retrieveKnowledge()` (workspace, status, audience and retention filtered in SQL before ranking), `intelligence/gateway`, `intelligence/tools`, ADR-0002 (pgvector first).

## Method and limits

- npm: `registry.npmjs.org` (latest version, publish date, license field, dependency count, install scripts, `engines.node`).
- PyPI: `pypi.org/pypi/<name>/json`. Hugging Face: `huggingface.co/api/models/<id>` (license tag, revision, gated flag).
- License: root license file read from `raw.githubusercontent.com` (HEAD). Tags: `git ls-remote --tags`.
- **Advisories: NOT CHECKED.** GitHub advisory API and `api.osv.dev` are blocked for this session (HTTP 403). Run `pnpm audit` / OSV before adoption.
- Archived flag and commit activity: UNVERIFIED (GitHub REST is scoped to this repository). Publish dates are used as the maintenance signal.
- Resource numbers are from upstream documentation or model size class, not measured: UNVERIFIED.

Stack baseline: Node `>=22.12.0 <23`, TypeScript 6.0, Fastify 5.12.8, `pg` 8.23.1, PostgreSQL 16.

## 1. Language (Node/TypeScript, in-process)

| Component                                   | Upstream                                    | License (verified)               | Latest (date)                | Fit / boundary                                                                                                                         | Verdict                                                                                    |
| ------------------------------------------- | ------------------------------------------- | -------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Transformers.js `@huggingface/transformers` | huggingface/transformers.js                 | Apache-2.0                       | 4.3.2 (2026-10-27)           | Runs ONNX embedding, classifier, NER and reranker models in Node; worker-side only (`apps/worker`), behind an `EmbeddingPort`          | **Candidate** (local embeddings/classifiers without a Python service)                      |
| `onnxruntime-node`                          | microsoft/onnxruntime                       | MIT                              | 1.31.1 (2026-10-26)          | Native runtime used by Transformers.js; **has an install script** (pnpm blocks it; needs an explicit `onlyBuiltDependencies` decision) | Candidate, supply-chain review required                                                    |
| wink-nlp                                    | winkjs/wink-nlp                             | MIT                              | 2.4.0 (2025-06-30)           | Tokenize, sentence split, POS, entities (date, money, email, URL) for English; 0 runtime deps                                          | **Candidate** (deterministic preprocessing, T0 before any model)                           |
| compromise                                  | spencermountain/compromise                  | MIT                              | 14.21.0 (2026-11-26)         | Rule-based English parsing (dates, numbers, verbs); 2 deps                                                                             | Alternative to wink-nlp; pick one                                                          |
| natural                                     | NaturalNode/natural                         | MIT                              | 8.2.6 (2026-10-26)           | Stemmers, TF-IDF, classic classifiers; 14 deps                                                                                         | Reference only (overlap, heavier)                                                          |
| nlp.js `@nlpjs/nlp`                         | axa-group/nlp.js                            | MIT                              | 5.0.0-alpha.5 (2025-01-23)   | Intent + entity NLU; latest release is an alpha                                                                                        | Reject (stale alpha)                                                                       |
| chrono-node                                 | wanasit/chrono                              | MIT                              | 2.10.3 (2026-10-12)          | Natural-language date/time parsing ("next Tuesday 3pm"); 0 deps; output validated by zod, timezone from the workspace                  | **Candidate** (booking intents)                                                            |
| libphonenumber-js                           | gitlab.com/catamphetamine/libphonenumber-js | MIT (npm field; file UNVERIFIED) | 1.13.18 (2026-12-03)         | Phone entity parse/normalize; 0 deps                                                                                                   | **Candidate**                                                                              |
| franc                                       | wooorm/franc                                | MIT (npm field)                  | 6.2.0 (2024-01-11)           | Language detection; use only to tag input/metrics, never to reject non-English input (english-only rule)                               | Optional; slow release cadence                                                             |
| tiktoken / js-tiktoken                      | dqbd/tiktoken                               | MIT                              | 1.0.22 / 1.0.21 (2025-08-09) | Token counting for budgets; OpenAI vocabularies only, so wrong for Qwen models                                                         | Reject for budgets; use the model's own tokenizer via Transformers.js `AutoTokenizer`      |
| node-llama-cpp                              | withcatai/node-llama-cpp                    | MIT                              | 3.22.4 (2026-11-25)          | In-process GGUF inference; 28 deps, **install script**, native builds                                                                  | Reject in API process; inference stays behind `intelligence/gateway` as a separate service |
| ollama (JS client)                          | ollama/ollama-js                            | MIT                              | 0.6.4 (2026-09-29)           | Client for a local Ollama server                                                                                                       | Dev-only option; gateway adapter, not a dependency of domain code                          |

## 2. Language (models, English-focused, small)

| Model                                         | License tag (HF) | Revision       | Use                                                                                              | Verdict                                             |
| --------------------------------------------- | ---------------- | -------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| answerdotai/ModernBERT-base                   | apache-2.0       | `8949b909ec90` | Base for a fine-tuned intent classifier (T1, CPU)                                                | **Candidate**                                       |
| ibm-granite/granite-embedding-english-r2      | apache-2.0       | `47ea694b257b` | English embedding, long context                                                                  | **Candidate** (compare with Qwen3-Embedding-0.6B)   |
| Snowflake/snowflake-arctic-embed-m-v2.0       | apache-2.0       | `95c274148085` | Embedding                                                                                        | Alternative                                         |
| nomic-ai/nomic-embed-text-v1.5                | apache-2.0       | `e9b6763023c6` | Embedding, Matryoshka dims                                                                       | Alternative                                         |
| BAAI/bge-small-en-v1.5                        | mit              | `5c38ec7c405e` | Small CPU embedding (dev/test)                                                                   | Candidate for tests                                 |
| sentence-transformers/all-MiniLM-L6-v2        | apache-2.0       | `1110a243fdf4` | Tiny embedding (fixtures)                                                                        | Tests only                                          |
| cross-encoder/ms-marco-MiniLM-L6-v2           | apache-2.0       | `233902d25c44` | Small CPU reranker                                                                               | Candidate (cheap tier below bge-reranker)           |
| mixedbread-ai/mxbai-rerank-base-v2            | apache-2.0       | `3ea9d4dffa7d` | Reranker                                                                                         | Alternative                                         |
| urchade/gliner_medium-v2.1                    | apache-2.0       | `40ec419335d0` | English zero-shot NER (English variant of the GLiNER entry)                                      | Candidate                                           |
| dslim/bert-base-NER                           | mit              | `d1a3e8f13f8c` | Classic NER (PER/ORG/LOC/MISC)                                                                   | Fallback                                            |
| protectai/deberta-v3-base-prompt-injection-v2 | apache-2.0       | `90c9989b1a34` | Screen ingested documents and retrieved chunks for injection text (signal only; never authority) | **Candidate**                                       |
| google/embeddinggemma-300m                    | gemma (gated)    | `57c266a740f5` | Embedding                                                                                        | Reject (non-OSI terms; legal review OD-8 if wanted) |
| meta-llama/Llama-Prompt-Guard-2-86M           | other (gated)    | `a8ded8e697ce` | Injection classifier                                                                             | Reject (Llama license)                              |
| jinaai/jina-reranker-v2-base-multilingual     | cc-by-nc-4.0     | `9cfeff2df7d4` | Reranker                                                                                         | **Reject** (non-commercial)                         |

## 3. Language (Python services, out of process)

Only if a model service is justified; all sit behind the gateway as HTTP services with no database credentials.

| Component                 | Upstream                              | License           | Latest (date)                      | Use                                           | Verdict                                       |
| ------------------------- | ------------------------------------- | ----------------- | ---------------------------------- | --------------------------------------------- | --------------------------------------------- |
| Text Embeddings Inference | huggingface/text-embeddings-inference | Apache-2.0        | v1.10.1 (tag)                      | Embedding + reranker server                   | **Candidate** (single service for both)       |
| Infinity                  | michaelfeil/infinity                  | MIT               | `infinity-emb` 0.0.80 (2026-11-09) | Same role                                     | Alternative (0.0.x)                           |
| vLLM                      | vllm-project/vllm                     | Apache-2.0        | 0.35.0 (2026-12-08)                | LLM serving (T2+)                             | Candidate (GPU)                               |
| llama.cpp server          | ggml-org/llama.cpp                    | MIT               | `b13133` (tag)                     | CPU/GGUF serving (T1–T2)                      | Candidate (CPU)                               |
| sentence-transformers     | UKPLab/sentence-transformers          | Apache-2.0 (PyPI) | 6.3.0 (2026-11-11)                 | Train/fine-tune embeddings (Model Factory)    | Candidate (offline only)                      |
| SetFit                    | huggingface/setfit                    | Apache-2.0 (PyPI) | 1.2.0 (2026-09-04)                 | Few-shot intent classifier training           | **Candidate** (Model Factory; export to ONNX) |
| spaCy                     | explosion/spaCy                       | MIT               | 3.8.21 (2026-12-09)                | English NER/rules pipeline                    | Alternative to GLiNER                         |
| Presidio analyzer         | microsoft/presidio                    | MIT               | 2.2.366 (2026-10-27)               | PII detection before indexing and before logs | **Candidate**                                 |
| Lingua                    | pemistahl/lingua-py                   | Apache-2.0        | 2.2.0 (2026-03-09)                 | Accurate language detection                   | Optional (same rule as franc)                 |

## 4. Knowledge: ingestion and chunking

| Component                | Upstream                     | License         | Latest (date)        | Use / boundary                                                            | Verdict                                          |
| ------------------------ | ---------------------------- | --------------- | -------------------- | ------------------------------------------------------------------------- | ------------------------------------------------ |
| unpdf                    | unjs/unpdf                   | MIT             | 3.0.0 (2026-12-07)   | PDF text in Node (bundles pdf.js); 0 deps; major release 3 days old: wait | **Candidate** (Node path)                        |
| pdfjs-dist               | mozilla/pdf.js               | Apache-2.0      | 6.5.438 (2026-11-01) | Direct PDF parsing; `engines.node >=22.13.0` (repo allows 22.12)          | Via unpdf                                        |
| mammoth                  | mwilliamson/mammoth.js       | BSD-2-Clause    | 1.13.1 (2026-12-05)  | DOCX to HTML/text                                                         | **Candidate**                                    |
| officeparser             | harshankur/officeParser      | MIT (npm field) | 8.9.0 (2026-11-18)   | DOCX/PPTX/XLSX/ODT text; `engines.node >=22.23.4`                         | Candidate after Node bump                        |
| @mozilla/readability     | mozilla/readability          | Apache-2.0      | 0.6.0 (2025-03-03)   | Main text of web pages (needs a DOM such as linkedom)                     | Candidate (Node alternative to Trafilatura)      |
| turndown                 | mixmark-io/turndown          | MIT             | 7.2.5 (2026-11-04)   | HTML to Markdown before chunking                                          | Candidate                                        |
| @langchain/textsplitters | langchain-ai/langchainjs     | MIT             | 1.0.2 (2026-09-27)   | Recursive/Markdown splitters; 1 dep                                       | **Candidate** (only this package, not LangChain) |
| Chonkie                  | chonkie-inc/chonkie          | MIT             | 1.7.0 (2026-07-07)   | Semantic/late chunking (Python)                                           | Reference                                        |
| MarkItDown               | microsoft/markitdown         | MIT             | 0.1.10 (2026-12-03)  | Many formats to Markdown (Python)                                         | Alternative to Docling for simple files          |
| Unstructured             | Unstructured-IO/unstructured | Apache-2.0      | 0.27.39 (2026-12-02) | Partitioning many formats; heavy                                          | Reference (Docling already chosen)               |
| Apache Tika              | apache/tika                  | Apache-2.0      | 4.3.0 (tag)          | JVM server, 1000+ formats                                                 | Fallback service for rare formats                |

Rule: parsers run in `apps/worker` on uploaded bytes, with size/page/time limits, no network, and output stored as an untrusted draft until approval (`knowledge_documents` status flow).

## 5. Knowledge: storage and retrieval

| Component                | Upstream                | License                         | Latest                                  | Fit                                            | Verdict                                                                            |
| ------------------------ | ----------------------- | ------------------------------- | --------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| pgvector-node `pgvector` | pgvector/pgvector-node  | MIT                             | 0.3.1 (2026-11-04), `engines.node >=22` | Type helpers for `pg`; 0 deps                  | **Candidate** (with pgvector, ADR-0002)                                            |
| pgvectorscale            | timescale/pgvectorscale | PostgreSQL License              | 0.9.1 (tag)                             | StreamingDiskANN index; Rust/pgrx build        | Later, only on measured need                                                       |
| pg_textsearch            | timescale/pg_textsearch | PostgreSQL License              | v1.6.1 (tag)                            | BM25 in PostgreSQL; **supports PG 17–19 only** | Blocked on PG16; revisit at a PG upgrade (permissive alternative to ParadeDB AGPL) |
| VectorChord              | tensorchord/VectorChord | AGPL-3.0 or Elastic License 2.0 | 1.1.1 (tag)                             | Vector index                                   | **Reject** (license)                                                               |

Tenant isolation (mandatory, all options): embeddings live in a tenant table with `workspace_id NOT NULL`, `(workspace_id, id)` key, RLS enabled and forced; queries filter workspace, status, audience and retention before ranking (keep `retrieveKnowledge()` rule); use pgvector iterative index scans so filtered HNSW results are not short; no shared cross-tenant index outside PostgreSQL; embedding/reranker services receive text only, never workspace credentials, and store nothing.

## 6. Complete RAG/knowledge systems (whole-repo import rejected)

| System                     | License                                                                                      | Note                                       | Verdict                          |
| -------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------- |
| LlamaIndex.TS `llamaindex` | MIT                                                                                          | 0.12.1 (2025-12-02), no release for a year | Reference only                   |
| Haystack                   | Apache-2.0                                                                                   | 3.5.0 (2026-11-10), Python                 | Reference for pipeline design    |
| RAGFlow                    | Apache-2.0                                                                                   | v1.1.0; full platform                      | Reference only                   |
| AnythingLLM                | MIT                                                                                          | v1.20.0; full app                          | Reference only                   |
| Onyx                       | MIT core + Onyx Enterprise License in `ee/`                                                  | v5.2.3                                     | Reference only; never copy `ee/` |
| Dify                       | modified Apache-2.0: **forbids operating a multi-tenant service** without written permission | —                                          | **Reject**                       |

## 7. Recommended assembly for the Knowledge assistant (proposal for ENGINEER)

1. Ingestion (worker): unpdf + mammoth + Readability/turndown (Node); Docling as the service path for complex layouts. Presidio and the injection classifier mark chunks; flagged chunks need human approval.
2. Chunking: `@langchain/textsplitters` (Markdown/recursive), chunk rows linked to `knowledge_documents` with provenance.
3. Embeddings: one multilingual model chosen by an eval on our golden set in all five languages (Qwen3-Embedding-0.6B vs bge-m3 vs multilingual-e5-large); served by TEI, or by Transformers.js in the worker for small loads.
4. Retrieval: PostgreSQL FTS + pgvector, fused with RRF, then cross-encoder rerank; filters in SQL before ranking.
5. Language layer: wink-nlp + chrono-node + libphonenumber-js as the English fast path; a multilingual SetFit intent classifier as T1 for all five languages; LLM only when confidence is low.

Custom build still needed: workspace-scoped chunk/embedding schema and RLS, ingestion state machine, eval harness and cross-tenant leakage tests, embedding model versioning and re-index migration.

## Log

| Timestamp (UTC)   | Task      | Sender     | Recipient | Status       | Entry                                                                                              |
| ----------------- | --------- | ---------- | --------- | ------------ | -------------------------------------------------------------------------------------------------- |
| 2026-12-10T02:05Z | TASK-0034 | RESEARCHER | ENGINEER  | IN_PROGRESS  | Branch `research` created from `origin/dev` `cae1e00`; prior research reviewed to avoid duplicates |
| 2026-12-10T02:25Z | TASK-0034 | RESEARCHER | ENGINEER  | UNDER_REVIEW | Report delivered; advisories NOT CHECKED (network block); no component approved                    |
| 2026-12-10T02:35Z | TASK-0034 | RESEARCHER | ENGINEER  | UNDER_REVIEW | Section 0 added: multilingual scope from FI-0064–FI-0066 found in the registry                     |
