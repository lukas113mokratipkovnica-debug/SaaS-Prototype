# Knowledge & Memory Engine ("The Brain"): design concept

Status: **concept for Founder review. No code.** Requested by the Founder on 2026-12-09 (project thread "Design the Brain knowledge engine"). Evidence and sources: `RESEARCH.md` in this folder. Assumptions are marked **[A]**; open Founder decisions are listed in §13.

## 1. Purpose and scope

The Brain is the platform's governed knowledge service. For each workspace it continuously ingests information, extracts atomic facts, verifies and scores them, resolves conflicts against what it already knows, links them to entities, and stores them with full provenance and history. Digital employees, modules and people query it and get either a cited answer or an explicit `INSUFFICIENT_DATA` with the exact queries or tools that would close the gap.

It is **not** a free-acting agent and **not** a security or business authority:

- It has no tools that change business data. Its only writes are knowledge commits.
- Modules stay the authority for their own data (orders, stock, bookings). The Brain stores facts _about_ that data with a reference to the record; it never overrides a module record.
- Model output proposes; deterministic server code validates, scores, resolves and commits (AGENTS.md rule 3).
- Knowledge never becomes a business rule, permission or price automatically (spec §16).

## 2. Place in the architecture

| Question            | Answer                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spec home           | §16 memory layers (semantic + episodic + procedural), F6 "RAG, knowledge provenance". Layout: `intelligence/memory` (spec §05) with the `core/memory` port from F6-01.                                                                                                                                 |
| Phase               | Foundation **K1 extends F4** (F4 already has `knowledge_documents` and retrieval). Main build **K2–K3 in F6**. **K4 feeds F5/F7/F8.** See §12.                                                                                                                                                         |
| Runtime             | Inside the modular monolith: pipeline stages run as jobs in `apps/worker`; query API in `apps/api`; models only through `intelligence/gateway`. Optional Python sidecar for document parsing (K3) behind an adapter.                                                                                   |
| Who uses it         | Digital employees through registered tools (`knowledge.search`, `knowledge.answer`, `knowledge.get_fact`, `knowledge.propose`); modules through an in-process interface and outbox events; staff through a curator console in the tenant plane; the Founder plane for the platform-wide public corpus. |
| Relation to F5      | Episodic facts about incidents and recoveries feed diagnostics; the Brain is itself a supervised worker with leases, checkpoints and quarantine.                                                                                                                                                       |
| Relation to F6 rest | Feedback and evals use Brain facts as data; RAG is not training (rule in `.claude/rules/ai-intelligence.md`).                                                                                                                                                                                          |
| Relation to F7      | Recurring `knowledge_gaps` become inputs to gap detection and module proposals, never direct code changes.                                                                                                                                                                                             |

Memory layers mapped to storage:

| Layer (spec §16) | Stored as                                                                                                  | Lifetime                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------- |
| Working          | F6-01 namespaced store, task-scoped                                                                        | TTL of the task            |
| Episodic         | facts with `kind = EVENT`, from outbox events and verified interactions                                    | retention policy           |
| Semantic         | facts + entities + evidence (this design) and approved documents                                           | until superseded/retracted |
| Procedural       | versioned workflows and rules: **proposals only** from the Brain, approved by staff into the owning module | module versioning          |
| Collective       | cross-tenant aggregates: **off**; research only, needs legal approval (§13)                                | —                          |

## 3. Components

```
 sources ──► [1 Ingress] ──► [2 Normalize] ──► [3 Extract] ──► [4 Validate+Ground]
                                                                   │
   [9 Query API] ◄── storage ◄── [8 Commit] ◄── [7 Link] ◄── [6 Resolve] ◄── [5 Score]
        │                                         ▲
   [10 Curator]  [11 Freshness scheduler] ────────┘     [12 Evals + monitors]
```

| #   | Component            | Build or assemble                                                                   | Responsibility                                                                                                                                                                                                                |
| --- | -------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Ingress adapters     | Build thin adapters on existing outbox consumer, upload API, connectors             | Accept: module outbox events, uploaded documents, staff notes, assistant conversations (opt-in), connector payloads, allow-listed web sources. Record a `source` row (hash, type, authority tier, ACL) before any processing. |
| 2   | Normalizer           | Assemble: Docling (documents), Trafilatura (web), own text cleanup                  | Strip formatting artifacts and boilerplate, split into sentences/chunks with character offsets, exact dedup by SHA-256, PII classification.                                                                                   |
| 3   | Extractor            | Build prompt + zod schema; model via gateway; optional GLiNER pre-pass              | Claimify-style: select verifiable sentences, disambiguate, decompose into atomic facts, decontextualize. Output an **ExtractionProposal** (§6.1). No tools, no memory write access.                                           |
| 4   | Validator + grounder | Build (deterministic)                                                               | Schema check; every `EXTRACTED_FACT` must cite a span whose quote occurs verbatim in the normalized source (else rejected or downgraded to `INFERRED_INSIGHT`/dropped); predicate in vocabulary; values typed; dates parsed.  |
| 5   | Scorer               | Build (deterministic rules, §7)                                                     | Confidence from source authority, grounding, corroboration by independent sources, consistency with memory.                                                                                                                   |
| 6   | Conflict resolver    | Build (deterministic, §8)                                                           | Compare against current facts with the same fact key: NEW, REINFORCE, SUPERSEDE, CONFLICT, REJECT.                                                                                                                            |
| 7   | Linker               | Build; entity resolution with PG trigram + embeddings; LLM only for ambiguous pairs | Resolve entity mentions to entities (reversible merges); attach facts as edges; record inferred insights with their premises; detect gaps (missing required predicates, stale facts, unanswered queries).                     |
| 8   | Committer            | Build on existing transaction/outbox helpers                                        | One transaction: commit row + facts + evidence + conflicts + gaps + audit + outbox `knowledge.committed`. Embeddings computed after commit by a separate idempotent job.                                                      |
| 9   | Query API            | Build on existing `retrieveKnowledge` pattern; pgvector + FTS                       | Hybrid retrieval (§9), as-of-time queries, answers with fact citations or `INSUFFICIENT_DATA`.                                                                                                                                |
| 10  | Curator console      | Build in tenant plane                                                               | Staff resolve conflicts, approve merges, confirm facts, retract sources, answer gaps. Every decision audited.                                                                                                                 |
| 11  | Freshness scheduler  | Build on worker leases                                                              | Re-verify facts past their freshness window, expire TTLs, recompute derived inferences when premises change ("sleep-time" consolidation).                                                                                     |
| 12  | Evals + monitors     | Assemble: RAGAS, HHEM (offline); own golden set                                     | Extraction precision/recall, conflict-decision accuracy, faithfulness, abstention, poisoning and cross-tenant suites.                                                                                                         |

## 4. Operating loop (the Founder's pipeline, made executable)

| Founder step            | Implemented by | Change from the original wording and why                                                                                                                                                                                                                                                                        |
| ----------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 DECONSTRUCT           | 2 + 3          | Add **evidence spans** (offsets + quote) for each fact, so "directly stated" is checkable by code, not by trust in the model.                                                                                                                                                                                   |
| 2 VERIFY & SCORE        | 4 + 5          | Confidence is **computed by rules**, not chosen by the model; the model's own certainty is one capped input. Source authority caps confidence (poisoning defense).                                                                                                                                              |
| 3 RESOLVE CONFLICTS     | 6              | Adds the **fact key** and **predicate cardinality**: two different values only conflict if the predicate allows one value at a time and the valid-time ranges overlap. "Newer" means newer _valid time_ from an equal-or-higher authority, not newer ingestion. Adds REJECT for lower-authority contradictions. |
| 4 SYNTHESIZE & LINK     | 7              | Inferences are stored separately with their premises and are recomputed or withdrawn when a premise changes. They never exceed MEDIUM and never feed another inference without review **[A]**.                                                                                                                  |
| 5 STRUCTURE FOR STORAGE | 8              | One canonical store (PostgreSQL) with derived indexes (FTS, vector, graph view) rebuilt from it, instead of writing three stores in parallel.                                                                                                                                                                   |

## 5. Data model (PostgreSQL, all tables workspace-scoped)

Every table: `tenant_id`, `workspace_id uuid NOT NULL`, PK `(workspace_id, id)`, composite FKs, RLS enabled and forced, `app_runtime` grants minimal (AGENTS.md rule 1). Append-only tables get INSERT/SELECT only.

| Table              | Key columns                                                                                                                                                                                                                                                                                                                                                                                                                                               | Notes                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kb_sources`       | `source_type` (MODULE_EVENT, DOCUMENT, STAFF_NOTE, CONVERSATION, CONNECTOR, WEB, SYSTEM), `authority_tier` (0–5), `locator`, `content_sha256`, `retrieved_at`, `audience`/ACL, `retain_until`, `status` (ACTIVE, QUARANTINED, RETRACTED)                                                                                                                                                                                                                  | Normalized text stored or referenced; quarantine retracts every fact that depends only on it.                                                                            |
| `kb_commits`       | `idempotency_key` (unique per workspace), `source_id`, `extractor_model`, `extractor_revision`, `prompt_version`, `schema_version`, `status`, `created_at`                                                                                                                                                                                                                                                                                                | Append-only log; replays are no-ops.                                                                                                                                     |
| `kb_predicates`    | `name`, `domain`, `value_type` (ENTITY, TEXT, NUMBER, MONEY, DATE, BOOL, QUANTITY), `cardinality` (ONE, MANY), `temporal` (bool), `freshness_days`, `status`                                                                                                                                                                                                                                                                                              | Controlled vocabulary per domain; modules contribute predicates through their manifest **[A]**. New predicates proposed by the extractor stay `PROPOSED` until approved. |
| `kb_entities`      | `entity_type`, `canonical_name`, `aliases[]`, `external_ref` (module record ref), `merged_into`, `embedding`                                                                                                                                                                                                                                                                                                                                              | Merges are reversible (`merged_into`, never delete).                                                                                                                     |
| `kb_facts`         | `fact_key` (hash of subject, predicate, qualifiers), `subject_id`, `predicate`, `object_entity_id` or `value` (jsonb, typed), `qualifiers` (jsonb), `statement` (self-contained text), `kind`, `epistemic_type`, `confidence`, `status`, `valid_from`, `valid_to`, `observed_at`, `recorded_at`, `superseded_at`, `superseded_by`, `version`, `last_verified_at`, `corroboration_count`, `audience`, `sensitivity`, `retain_until`, `embedding`, `search` | One table is both the fact list and the graph's edge list (no dual write).                                                                                               |
| `kb_fact_evidence` | `fact_id`, `source_id`, `commit_id`, `span_start`, `span_end`, `quote_sha256`, `support` (SUPPORTS, REFUTES)                                                                                                                                                                                                                                                                                                                                              | Many evidence rows per fact; corroboration counted per independent source.                                                                                               |
| `kb_fact_premises` | `fact_id` (inferred), `premise_fact_id`                                                                                                                                                                                                                                                                                                                                                                                                                   | Invalidation cascade for inferences.                                                                                                                                     |
| `kb_conflicts`     | `fact_key`, `fact_ids[]`, `conflict_type` (VALUE, TEMPORAL, ENTITY_IDENTITY), `status` (OPEN, RESOLVED, DISMISSED), `resolution`, `resolved_by`, `resolved_at`                                                                                                                                                                                                                                                                                            | Both hypotheses stay `CONFLICTED` until resolved.                                                                                                                        |
| `kb_gaps`          | `question`, `entity_ids[]`, `predicate`, `required_action` (tool or query), `status`, `occurrences`                                                                                                                                                                                                                                                                                                                                                       | Fed by extraction, retrieval misses and freshness checks.                                                                                                                |

Enumerations:

- `kind`: STATEMENT, EVENT, PREFERENCE, PREDICTION, RULE_CANDIDATE, DEFINITION (spec §16: fact vs preference vs prediction vs unverified claim).
- `epistemic_type`: EXTRACTED_FACT, INFERRED_INSIGHT.
- `confidence`: HIGH, MEDIUM, LOW, UNVERIFIED.
- `status`: ACTIVE, SUPERSEDED (was true, replaced by newer valid-time fact), CONFLICTED, RETRACTED (found wrong or source withdrawn), EXPIRED (TTL), REJECTED (kept only in the commit log). This mirrors Wikidata's distinction between outdated and deprecated.

Time model (bi-temporal): `valid_from`/`valid_to` = when it is true in the world; `observed_at` = when the source said it; `recorded_at`/`superseded_at` = when the Brain learned and replaced it. Queries take an `as_of` (world) and optionally `known_at` (system) time. Nothing time-sensitive is stored without `valid_from` or an explicit `UNKNOWN_VALID_TIME` flag.

## 6. Commit schemas (improved)

The Founder's schema is kept in spirit. It is split in two, because the model must not write the parts that carry authority.

### 6.1 ExtractionProposal (model output, validated by zod)

```json
{
  "schema_version": "brain.extraction/1",
  "source_ref": "src_01J...",
  "domain": "inventory",
  "entities": [
    { "ref": "e1", "type": "SUPPLIER", "name": "Acme d.o.o.", "aliases": ["Acme"] },
    { "ref": "e2", "type": "PRODUCT", "name": "Espresso beans 1 kg" }
  ],
  "atomic_facts": [
    {
      "ref": "f1",
      "statement": "Acme d.o.o. supplies Espresso beans 1 kg at 18.50 EUR per unit.",
      "subject": "e2",
      "predicate": "supplier_unit_price",
      "value": { "type": "MONEY", "amount_minor": 1850, "currency": "EUR" },
      "qualifiers": { "supplier": "e1" },
      "kind": "STATEMENT",
      "epistemic_type": "EXTRACTED_FACT",
      "evidence": [{ "span_start": 120, "span_end": 188, "quote": "Espresso 1kg – 18,50 € (Acme)" }],
      "valid_from": "2026-12-01",
      "valid_to": null,
      "model_certainty": "HIGH"
    },
    {
      "ref": "f2",
      "statement": "The supplier unit price of Espresso beans 1 kg rose by 12% since the previous price list.",
      "subject": "e2",
      "predicate": "supplier_price_change_pct",
      "value": { "type": "NUMBER", "value": 12 },
      "kind": "STATEMENT",
      "epistemic_type": "INFERRED_INSIGHT",
      "premises": ["f1", "fact:01J...prev_price"],
      "reasoning": "18.50 vs 16.50 in the previous active fact."
    }
  ],
  "proposed_predicates": [],
  "knowledge_gaps": [
    {
      "question": "Is the 18.50 EUR price VAT-inclusive?",
      "entities": ["e2"],
      "required_action": { "type": "ASK_STAFF", "detail": "Confirm VAT treatment on Acme price list" }
    }
  ],
  "tags": ["price-list", "supplier"]
}
```

### 6.2 MemoryCommit (built by server code, stored and emitted)

```json
{
  "schema_version": "brain.commit/1",
  "commit_id": "kc_01J...",
  "idempotency_key": "sha256(source_sha256 + extractor_revision + prompt_version)",
  "workspace_id": "from verified context, never from the model",
  "source": {
    "id": "src_01J...",
    "type": "DOCUMENT",
    "authority_tier": 2,
    "content_sha256": "…",
    "observed_at": "2026-12-09T10:02:00Z"
  },
  "extractor": { "model_id": "…", "revision": "…", "prompt_version": "extract/3" },
  "recorded_at": "2026-12-09T10:02:07Z",
  "facts": [
    {
      "fact_id": "fact_01J...",
      "fact_key": "sha256(e2|supplier_unit_price|supplier=e1)",
      "confidence": "MEDIUM",
      "confidence_reasons": ["tier_2_source", "span_grounded", "no_corroboration"],
      "decision": "SUPERSEDE",
      "supersedes": "fact_01H...",
      "status": "ACTIVE",
      "version": 2
    }
  ],
  "rejected": [{ "ref": "f9", "reason": "SPAN_NOT_FOUND" }],
  "conflicts": [{ "conflict_id": "kx_01J...", "fact_ids": ["…", "…"], "type": "VALUE", "status": "OPEN" }],
  "gaps": ["gap_01J..."],
  "entity_links": [{ "ref": "e1", "entity_id": "ent_01H...", "method": "ALIAS_EXACT" }]
}
```

### 6.3 What changed and why

| Change                                                                          | Why                                                                                                                                                                          |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Split proposal (model) from commit (server)                                     | Model output never carries authority: workspace, confidence, decision and status are set by code.                                                                            |
| `schema_version`, `commit_id`, `idempotency_key`                                | Replays and retries must not duplicate knowledge (rule 2); schemas will evolve.                                                                                              |
| Entities as objects with local `ref`, type and aliases                          | Plain strings cannot be resolved, merged or linked reliably.                                                                                                                 |
| Facts carry `subject` / `predicate` / typed `value` / `qualifiers`              | Conflict detection needs a comparable key and typed values (money in minor units, dates); `relations` become facts whose value is an entity, so there is one store, not two. |
| `evidence` spans with quote                                                     | Lets code verify "directly stated"; failing spans are rejected (zero-hallucination rule enforced, not requested).                                                            |
| `premises` + `reasoning` for INFERRED_INSIGHT                                   | Inferences are auditable and are withdrawn when a premise changes.                                                                                                           |
| `kind`                                                                          | Spec §16 requires separating facts, preferences, predictions and unverified claims.                                                                                          |
| `valid_from`/`valid_to` + `observed_at` + `recorded_at` replace one `timestamp` | One timestamp cannot say both "true since" and "learned at"; bi-temporal queries need both.                                                                                  |
| `UNVERIFIED` added to fact confidence                                           | The Founder's pipeline lists it, the original fact enum omitted it.                                                                                                          |
| `model_certainty` instead of `confidence` in the proposal                       | The model's certainty is one capped input; content-inferred trust can be gamed (RESEARCH.md §5.5).                                                                           |
| `conflicts` and `knowledge_gaps` as objects                                     | Strings cannot be resolved, tracked or turned into the "exact queries or tools required".                                                                                    |
| `extractor` model/revision/prompt version                                       | Reproducibility; re-extraction when the model changes.                                                                                                                       |
| `rejected[]` with reasons                                                       | Rejections are evidence for evals and for detecting a misbehaving source.                                                                                                    |

### 6.4 `INSUFFICIENT_DATA` response (query side)

```json
{
  "status": "INSUFFICIENT_DATA",
  "question": "What is our current VAT-inclusive cost for espresso beans?",
  "known": [{ "fact_id": "fact_01J...", "statement": "…", "confidence": "MEDIUM", "valid_from": "2026-12-01" }],
  "missing": [{ "what": "VAT treatment of supplier price", "required_action": { "type": "ASK_STAFF" } }],
  "as_of": "2026-12-09T10:05:00Z"
}
```

## 7. Scoring rules (deterministic) **[A] thresholds to be tuned on the golden set**

Source authority tiers:

| Tier | Source                                                                  | Max confidence                                              |
| ---- | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| 0    | System of record: module data and outbox events                         | HIGH                                                        |
| 1    | Staff-approved documents and curator confirmations                      | HIGH                                                        |
| 2    | Connected business systems and official external sources (allow-listed) | HIGH with corroboration, else MEDIUM                        |
| 3    | Other allow-listed web sources, uploaded unapproved documents           | MEDIUM                                                      |
| 4    | Customer or staff conversation                                          | LOW                                                         |
| 5    | Model inference, unknown provenance                                     | LOW (INFERRED_INSIGHT max MEDIUM only if all premises HIGH) |

Rules:

1. Start from the tier cap. Ungrounded span → reject. Model certainty can lower, never raise.
2. Corroboration by an **independent** source (different origin, not a copy: different content hash and different publisher) raises one level up to the tier cap of the best source. Repeats from the same source never count.
3. Contradiction by an equal-or-higher tier lowers to UNVERIFIED pending resolution.
4. Facts past `freshness_days` of their predicate drop one level until re-verified; past TTL they become EXPIRED.
5. Only HIGH facts may be used as premises for actions in risk class ≥ medium; the tool guard enforces this, not the Brain **[A]**.

## 8. Conflict resolution rules (deterministic)

Candidate set: ACTIVE and CONFLICTED facts with the same `fact_key` (same subject, predicate, qualifiers) in the workspace.

| Case                                                              | Decision                                                                                            |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| No candidate                                                      | NEW                                                                                                 |
| Same value, overlapping valid time                                | REINFORCE: add evidence, update `last_verified_at`, maybe raise confidence (rule 2)                 |
| Predicate cardinality MANY, different value                       | NEW (no conflict)                                                                                   |
| Different value, new `valid_from` later than old, tier ≥ old tier | SUPERSEDE: old gets `valid_to` = new `valid_from`, status SUPERSEDED, `superseded_by`; flag UPDATED |
| Different value, same/overlapping valid time, higher tier         | SUPERSEDE; old marked RETRACTED if the higher tier explicitly refutes it, else SUPERSEDED           |
| Different value, overlapping valid time, equal tier               | CONFLICT: both CONFLICTED, `kb_conflicts` row, gap created, curator notified                        |
| Different value, lower tier than an ACTIVE HIGH fact              | REJECT (kept in commit log as contradicting evidence; repeated rejections raise a curator alert)    |
| Tier 0 (system of record) disagrees with anything                 | Tier 0 wins; others SUPERSEDED/RETRACTED. Module data is the authority.                             |
| Entity identity doubt (two entities may be one)                   | ENTITY_IDENTITY conflict; no merge until confirmed above a threshold or by a curator                |

A conflict is resolved only by: a higher-tier source, a curator decision, or a module record. Never by an LLM vote.

## 9. Retrieval

1. Build the trusted context: workspace from the verified session, caller audience, agent scopes (from server state).
2. **Filter before ranking**, in SQL: workspace (RLS + explicit predicate), status ACTIVE (or as-of view), audience/ACL, sensitivity allowed for the caller, retention.
3. Candidate generation: PostgreSQL FTS on `statement` + pgvector HNSW (iterative scan enabled) on the same filtered set; fuse with RRF (k = 60) **[A]**.
4. Graph expansion: 1–2 hops over facts whose value is an entity (recursive CTE, same filters), scored by HippoRAG-style personalized PageRank only if measured to help.
5. Optional cross-encoder rerank (bge-reranker-v2-m3).
6. Return facts with IDs, confidence, valid time and evidence locators. Retrieved text is wrapped as untrusted data for any model.
7. `knowledge.answer`: the model writes an answer that cites only fact IDs from step 6; a validator rejects uncited sentences and foreign IDs; below a coverage threshold the response is `INSUFFICIENT_DATA` (§6.4).

Documents in `knowledge_documents` stay searchable alongside facts (one fused result list) until extraction covers them.

## 10. Security and multi-tenancy

| Threat                                       | Control                                                                                                                                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cross-tenant leakage (facts, vectors, graph) | All tables workspace-scoped with forced RLS; vector and graph queries carry the workspace predicate before ranking; cross-tenant negative test for every table, query, cache key and event (tenancy rules).                          |
| Tenant-level shared knowledge                | Not in v1 **[A]**: workspace-only. A later explicit "tenant corpus" with its own ACL if the Founder wants it (§13).                                                                                                                  |
| Platform public corpus                       | Separate read-only corpus curated in the Founder plane (e.g. regulations); tenants read it, never write it; tenant data never flows into it.                                                                                         |
| Memory poisoning / indirect prompt injection | Extractor has no tools; source text is data; provenance caps confidence; conversation facts are tier 4; no automatic promotion to rules; per-source rate limits; source quarantine retracts dependent facts; MINJA-style eval suite. |
| Model output as authority                    | Workspace, confidence, status, decisions are set by code; zod validation; unknown fields rejected.                                                                                                                                   |
| SSRF via web ingestion                       | No URL tool for agents. A governed fetcher with an allow-list per workspace, DNS/IP checks, size and time limits, robots and terms respected.                                                                                        |
| PII and secrets                              | Classify at normalization; sensitivity label on facts; redaction before external providers; secrets never stored (pattern scanner reject). Embeddings are treated as sensitive as the text.                                          |
| Right to erasure / correction                | Delete source → evidence removed → facts with no remaining evidence RETRACTED and tombstoned, embeddings deleted, dependent inferences withdrawn; audit keeps only IDs and hashes.                                                   |
| Cost abuse / runaway ingestion               | Per-workspace budgets in the gateway, queue quotas, max facts per source, circuit breakers.                                                                                                                                          |
| Data residency                               | Model fallback never changes residency or provider approval (existing gateway rule).                                                                                                                                                 |

## 11. Risks

| Risk                                                      | Impact | Mitigation                                                                                                        |
| --------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| Small CPU models extract poorly (development is CPU-only) | High   | Golden-set gate before enabling LLM extraction per source type; tier 0/1 sources first (no LLM needed).           |
| Entity resolution errors cascade                          | High   | Reversible merges, curator review below threshold, entity-level conflict type.                                    |
| Predicate vocabulary drift (same meaning, many names)     | Medium | Controlled vocabulary per domain, proposals need approval, module manifests declare predicates.                   |
| Conflict queue overwhelms staff                           | Medium | Auto-resolve by tier and valid time; only equal-tier overlaps go to people; batch UI.                             |
| Benchmark-driven choices mislead                          | Medium | Own golden set is the gate (RESEARCH.md §5.10).                                                                   |
| PostgreSQL scale (facts × embeddings per workspace)       | Medium | Partition by workspace hash later; Qdrant/AGE only on measured need (ADR-0002).                                   |
| Web content copyright and terms                           | Medium | Store facts and short quotes with locators; full text retention policy; allow-listed sources only (legal review). |
| Python sidecars add supply-chain surface                  | Low    | Only Docling/Trafilatura, pinned, isolated container, no network except the fetcher.                              |

## 12. Phased build plan

| Step | Phase                             | Deliver                                                                                                                                                                                                                                                              | Exit gate                                                                                                                                           |
| ---- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| K0   | now                               | This design, ADR draft, Founder decisions (§13)                                                                                                                                                                                                                      | Founder approval                                                                                                                                    |
| K1   | F4 extension (after F2/F3 stable) | Schema (§5), commit log, predicate vocabulary from module manifests, **no-LLM ingestion** of tier 0 module events and tier 1 approved documents (structured mapping), deterministic resolver, exact + FTS retrieval, `knowledge.get_fact` / `knowledge.search` tools | Cross-tenant negative tests for every table and query; idempotent replay test; supersede/conflict unit tests; RLS forced verified                   |
| K2   | F6                                | LLM extraction via gateway with span grounding, scorer, pgvector hybrid retrieval with RRF, `knowledge.answer` with citation validator and `INSUFFICIENT_DATA`, golden set + evals                                                                                   | Extraction precision ≥ target **[A] 0.9** on golden set; zero uncited answer sentences; poisoning suite passes; no regression in F4 assistant evals |
| K3   | F6                                | Entity resolution, inferences with premises, gaps, curator console, freshness scheduler, Docling/Trafilatura ingestion, governed web fetcher, erasure cascade                                                                                                        | Erasure test end to end; SSRF tests; curator decisions audited; documented no-go where a target is missed                                           |
| K4   | F5/F7/F8                          | Incident knowledge for diagnostics (F5), gap → module proposal feed (F7), scale tests and optional Qdrant/AGE (F8), tenant corpus if approved                                                                                                                        | Per-phase gates in `docs/ARCHITECTURE.md` §8                                                                                                        |

No step starts before the Founder approves this concept and the phase it belongs to is active.

## 13. Open Founder decisions

1. **Placement:** start K1 as an F4 extension (recommended: reuses F4 knowledge and tools) or wait for F6.
2. **Storage:** PostgreSQL-only graph (recommended) vs a Graphiti sidecar with its own graph database (rejected here: SSPL/GPL backends, no RLS, Python runtime).
3. **Embedding model:** BGE-M3 (MIT) vs Qwen3-Embedding-0.6B (Apache-2.0); where it runs (CPU in dev, provider or GPU later).
4. **Sharing scope:** workspace-only (recommended for v1) vs tenant-wide corpus vs platform public corpus.
5. **Web ingestion:** allowed at all in v1, and which source classes (legal review of terms and copyright).
6. **Conversations as a source:** opt-in per workspace (recommended) or off.
7. **Collective layer:** stays off (recommended) until a legal and privacy review.

## 14. Assumptions

- **[A1]** Modules can declare predicates in their manifest (Module SDK extension needed).
- **[A2]** The F4 tool guard can read fact confidence to gate risky actions.
- **[A3]** Thresholds in §7, §9 and §12 are starting values to be tuned on the golden set.
- **[A4]** Workspace is the only sharing scope in v1.
- **[A5]** Python sidecars are acceptable for parsing (not for core logic); otherwise document ingestion waits.
