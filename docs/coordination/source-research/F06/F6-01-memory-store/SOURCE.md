# F6-01 Memory store implementation

- **Requirement (guide p.03, spec §16 memory layers):** a namespaced key/value memory interface (put, get, delete, search, list namespaces, TTL) as the port behind working, episodic, semantic and procedural memory.
- **License:** MIT (LangGraph Python and LangGraph.js). Notices: `../LICENSES/MIT-langgraph.txt`, `../LICENSES/MIT-langgraphjs.txt`.
- **Pins and file provenance:** `FILES.md`. npm `@langchain/langgraph-checkpoint` 1.2.3 MIT; PyPI `langgraph-checkpoint` 4.3.2 MIT.

## What to take

| File                                                                                     | Reuse                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `langgraphjs/libs/checkpoint/src/store/base.ts`                                          | Primary (TypeScript, matches repo stack). `BaseStore` contract: `batch`, `get`, `search` (filter, query, limit, offset), `put` (with `index` and `ttl`), `delete`, `listNamespaces`; `Item`/`SearchItem` shapes; namespace label validation. Port the interface, not the class. |
| `.../store/memory.ts`, `batch.ts`, `utils.ts`, `index.ts`                                | Reference in-memory implementation, batching of operations, filter matching. Usable only as a unit-test fake.                                                                                                                                                                   |
| `.../src/tests/store.test.ts`, `namespace.test.ts`                                       | Contract tests to port to Vitest and run against our PostgreSQL adapter.                                                                                                                                                                                                        |
| `langgraph/libs/checkpoint/langgraph/store/memory/__init__.py`, `store/base/__init__.py` | Guide's named source. Python original of the same contract, for cross-checking semantics.                                                                                                                                                                                       |

## Target integration point

The F6 memory namespace port (DECISIONS.md: "the memory namespace (F6) is a port"). New `core/memory` with namespace `[tenantId, workspaceId, layer, ...]` enforced by the adapter, never by caller input.

## Limitations

- In-memory store is not durable and has no tenant isolation (guide). Never use it outside tests.
- Upstream items have no provenance, ACL, confidence/verification status or version fields required by spec §16; add them in our schema.
- Do not adopt the LangGraph agent runtime for this; only the store contract.
