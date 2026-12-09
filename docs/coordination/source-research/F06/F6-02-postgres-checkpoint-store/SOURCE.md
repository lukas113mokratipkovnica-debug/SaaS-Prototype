# F6-02 Persistent checkpoint and store (PostgreSQL)

- **Requirement (guide p.03):** reuse supported PostgreSQL checkpoint and store interfaces; validate tenant boundaries and recovery.
- **License:** MIT. Notices: `../LICENSES/MIT-langgraphjs.txt`, `../LICENSES/MIT-langgraph.txt`.
- **Pins and file provenance:** `FILES.md`. npm `@langchain/langgraph-checkpoint-postgres` 1.2.0 MIT (deps: `pg`, peer `@langchain/langgraph-checkpoint`); PyPI `langgraph-checkpoint-postgres` 3.2.1 MIT.

## What to take

| File                                                                                     | Reuse                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `langgraphjs/.../src/store/store-migrations.ts`                                          | Store schema: `store(prefix, key, value jsonb, created_at, updated_at, expires_at)`, GIN index on value, TTL index; optional `store_vectors` with pgvector (HNSW/IVFFlat per distance metric). Translate into dbmate migrations with `tenant_id`/`workspace_id` columns and forced RLS. |
| `.../src/store/modules/*.ts`, `src/store/sql.ts`, `src/store/index.ts`                   | CRUD, namespace prefix query builder, search, TTL sweeper, vector ops. Pattern reference for our adapter.                                                                                                                                                                               |
| `.../src/migrations.ts`, `src/sql.ts`, `src/index.ts`                                    | Checkpoint tables (`checkpoints`, `checkpoint_blobs`, `checkpoint_writes`) and saver: put/get/list by thread and checkpoint id. Reference for resumable working memory.                                                                                                                 |
| `.../src/tests/*.int.test.ts`, `utils.test.ts`                                           | Integration tests (store, namespace matching, checkpoints) to port against our PostgreSQL.                                                                                                                                                                                              |
| `langgraph/libs/checkpoint-postgres/README.md`, `pyproject.toml`, `.../postgres/base.py` | Guide's named Python source; schema and semantics cross-check.                                                                                                                                                                                                                          |

## Target integration point

`core/memory` PostgreSQL adapter plus migrations in `database/`; pgvector is already a registry candidate (`docs/research/upstream-registry.md`). Tests in `tests/integration/f6/**`.

## Limitations

- Upstream has no tenant concept: namespaces are caller-supplied strings. Isolation must come from our RLS, not from prefixes.
- Upstream auto-creates tables and extensions at runtime (`setup()`); we use dbmate migrations only.
- Values are free JSON; add provenance, ACL, retention and verification columns (spec §16).
- Prefer porting SQL patterns over adding the npm package; if the package is adopted, pin it and run the integration tests first.
