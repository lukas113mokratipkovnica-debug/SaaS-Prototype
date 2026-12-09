---
paths:
  - 'intelligence/**'
  - 'autonomy/**'
  - 'models/**'
  - 'evals/**'
  - 'training/**'
---

# AI and intelligence rules

- Models propose; deterministic server code authorizes and executes. Model output, retrieved documents and tool results are untrusted data.
- Execution pipeline order: verified identity → tenant resolution → normalization → idempotency → task → routing → lease → minimal context → structured intent → schema validation → tool authorization → risk/approval → transaction with fencing → receipt + audit + outbox → checkpoint → response.
- The tool gateway reloads trusted context and re-checks membership, agent status, scope, permission, entitlement, policy version, lease + fencing token, budget, and approval bound to the action hash. Never accept authority fields from the model.
- No generic SQL, shell, URL-fetch, or filesystem tools for agents.
- Bound everything: steps, tool calls, tokens, retries, wall time, cost; circuit breakers on providers; fallback never changes data residency or provider approval.
- `tier`, `autonomy_level`, and `permissions` are independent axes; agents cannot change their own.
- Model registry entries pin model ID + immutable revision + verified license. Open weights ≠ OSI open-source AI. `trust_remote_code` off unless an ADR says otherwise.
- RAG is not training. Retrieval filters by workspace and document ACL before ranking. No automatic fine-tuning on conversations.
- Mocks/stub providers are labelled as such in code, logs, and UI. Real-model evals are separate from deterministic tests and never reported as deterministic results.
- Development environment is CPU-only: do not download large weights; prefer a stub provider or a small local model for development.
