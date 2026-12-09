# Backlog

Prioritized. Phases follow directive §27, aligned with Architecture Amendment V2.1 §8 (see `docs/ARCHITECTURE.md` §8). The module catalog is open-ended (ADR-0011); module work is tracked per catalog entry in `docs/product/module-catalog.md`. P0 = blocks the next phase, P1 = needed within the phase, P2 = when triggered. "Trigger" says when a deferred item becomes active.

## Owner actions (P0, cannot be done by an agent)

| ID        | Item                                                                                                                                                                                                                                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BL-OWN-01 | Branch protection on `main`: PR required, required checks `quality`, `integration`, `security`, no force push, CODEOWNERS review (OD-9). Blocked today: no `main` branch exists yet, and GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403). `main` exists since 2026-12-09; switch the repository's default branch to `main` (ADR-0012) |
| BL-OWN-02 | Decide OD-1 (first vertical), OD-2 (hosting/region), OD-3 (IdP), OD-5 (model providers + AI budget)                                                                                                                                                                                                                                                                             |
| BL-OWN-03 | Issue the Master Construction Directive                                                                                                                                                                                                                                                                                                                                         |
| BL-OWN-04 | Enable GitHub private vulnerability reporting and secret scanning push protection                                                                                                                                                                                                                                                                                               |

## F0 Discovery — remainder

| ID       | P   | Item                                                                                                                                                                                                         | Done when                                |
| -------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| BL-F0-01 | P0  | Specification traceability matrix (`docs/architecture/traceability.md`): every requirement in the plan, directive and Amendment V2.1 → phase, module, test; superseded 60-module requirements marked as such | every §/chapter mapped; gaps listed      |
| BL-F0-02 | P0  | Full-field risk register (directive §28: ID, cause, likelihood, impact, controls, owner, residual risk, review date, evidence) for R01–R14 plus discovered risks                                             | file exists and is reviewed by the owner |
| BL-F0-03 | P1  | Move open decisions into `docs/architecture/open-decisions.md` if the owner prefers the directive's layout over `docs/DECISIONS.md`                                                                          | owner preference                         |

## F1 Foundation

| ID        | P   | Item                                                                                                                                   |
| --------- | --- | -------------------------------------------------------------------------------------------------------------------------------------- |
| BL-F1-01  | P0  | Query-layer spike: Drizzle vs `pg` with typed helpers, proving `set_config` inside transactions and RLS under pooling (ADR-0004)       |
| BL-F1-02  | P0  | `core/tenancy`: tenants, workspaces, memberships tables with composite keys, forced RLS, cross-tenant negative tests                   |
| BL-F1-03  | P0  | `core/identity`: OIDC integration (after OD-3), server-side sessions, membership check per request                                     |
| BL-F1-04  | P0  | `core/authorization`: role/permission model, deny-by-default, tests for every role × action                                            |
| BL-F1-05  | P0  | `core/audit`: append-only audit log (no UPDATE/DELETE grants to runtime)                                                               |
| BL-F1-06  | P0  | Action receipts (idempotency) + transactional outbox + `apps/worker` publisher with leases and fencing tokens                          |
| BL-F1-07  | P0  | `apps/api`: Fastify 5, zod type provider, OpenAPI, structured errors, correlation ID, rate and payload limits, health/readiness probes |
| BL-F1-08  | P1  | `packages/contracts` (zod schemas → OpenAPI → client types)                                                                            |
| BL-F1-09  | P1  | `packages/observability`: pino logs + OpenTelemetry traces with redaction                                                              |
| BL-ARC-02 | P1  | Module boundary lint rules (dependency direction; no cross-module table access)                                                        |

## Universal Module Engine (Amendment V2.1, ADR-0011) — Phase 02 / F2 unless noted

| ID        | P   | Item                                                                                                                                                                                                         | Done when                                                                          |
| --------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| BL-MOD-01 | P0  | Module manifest specification (zod schema + JSON Schema): identity, version, kind, dependencies, compatibility, capabilities, permissions, entitlements, config, events, migrations, tools, health, recovery | schema versioned in `packages/contracts`; valid and invalid fixtures tested        |
| BL-MOD-02 | P0  | Module and capability registry with dependency and compatibility resolution; explicit refusal of incompatible sets                                                                                           | resolution tests incl. cycles, version conflicts, missing capabilities             |
| BL-MOD-03 | P0  | Per-workspace installation lifecycle: install, configure, upgrade, disable, migrate, recover; additive install, diff/conflict check, rollback or forward recovery                                            | lifecycle tests; disable keeps data; destructive migration needs separate approval |
| BL-MOD-04 | P0  | Preservation of tenant data and customizations on install/upgrade (config overlays, three-way merge)                                                                                                         | upgrade test keeps data and a customized setting                                   |
| BL-MOD-05 | P0  | Module SDK (`packages/module-sdk`) with conformance test kit: tenant isolation, permission negatives, lifecycle                                                                                              | a representative module passes the kit                                             |
| BL-MOD-06 | P0  | Entitlement and quota enforcement per installed module                                                                                                                                                       | entitlement negatives tested                                                       |
| BL-MOD-07 | P0  | Composable workspace: modules and versioned templates from multiple industries in one workspace; template = configuration bundle, no core code                                                               | two industries' modules coexist in one workspace (E2E)                             |
| BL-MOD-08 | P0  | Extension-interface proof: add a new module and a new template through documented interfaces without core changes                                                                                            | the diff touches only `modules/<new>` and template data                            |
| BL-MOD-09 | P0  | Representative modules that prove the engine (choice tied to OD-1), each genuinely domain-specific                                                                                                           | modules reach `tested` per catalog evidence rules                                  |
| BL-MOD-10 | P1  | Catalog status in the registry (proposed / in_development / tested / available / deprecated + blocked flag); UI shows only `available` as offerable                                                          | status transitions require evidence; UI test                                       |
| BL-MOD-11 | P1  | Module-aware assistants: per-module tools and knowledge through the shared gateway and Policy Guard (F4)                                                                                                     | allowed/denied tool tests per module                                               |
| BL-MOD-12 | P1  | Module-level health, isolation and recovery (F5); module-scoped validated learning (F6); SDK-based module candidates in the expansion sandbox (F7)                                                           | per-phase exit gates                                                               |
| BL-MOD-13 | P1  | Module boundary lint (extends BL-ARC-02): modules depend on core and SDK only, never on each other's tables                                                                                                  | lint fails on a cross-module import in a fixture                                   |

## Security and supply chain

| ID        | P   | Item                                                                                                                                                                                                                                                                                               | Trigger                     |
| --------- | --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| BL-SEC-01 | P1  | Threat model (STRIDE) per plane and trust boundary                                                                                                                                                                                                                                                 | start of F1                 |
| BL-SEC-02 | P1  | Run `/security-audit` (independent auditor) on the F0 hooks and config                                                                                                                                                                                                                             | before merging this branch  |
| BL-SEC-03 | P1  | Semgrep + OSV-Scanner in CI                                                                                                                                                                                                                                                                        | first application code (F1) |
| BL-SEC-04 | P2  | SBOM (syft) per build, cosign signing of images                                                                                                                                                                                                                                                    | first deployable image      |
| BL-SEC-05 | P1  | Install shellcheck so actionlint checks `run:` scripts                                                                                                                                                                                                                                             | next infra change           |
| BL-SEC-06 | P1  | Private vulnerability reporting enabled (owner)                                                                                                                                                                                                                                                    | now                         |
| BL-SEC-07 | P1  | Guard hook `git-push-protected` matches the whole command line, so a `git commit -m` whose message mentions "push" and a protected branch name is denied (seen 2026-12-09). Match only the arguments of the `git push` segment; add self-test cases. Security-sensitive change: independent review | next hook change            |

## Infrastructure and environment

| ID        | P   | Item                                                                                 | Trigger                                                                              |
| --------- | --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| BL-INF-01 | P1  | Verify `infra/compose/compose.yaml` on a machine with a Docker daemon                | first developer machine run                                                          |
| BL-INF-03 | P1  | Pin `postgres:16-bookworm` by digest in compose and CI                               | when the digest can be read from a trusted network (Docker Hub not reachable here)   |
| BL-INF-04 | P2  | pgvector-enabled PostgreSQL image for local and CI                                   | F6                                                                                   |
| BL-INF-05 | P1  | Cloud environment setup script: install gitleaks and actionlint, start PostgreSQL 16 | next session that needs them (propose through the environment tools, owner approves) |
| BL-INF-06 | P2  | Upgrade to TypeScript 7 when typescript-eslint supports it (ADR-0009)                | typescript-eslint release                                                            |

## Later phases (summary; detail when the phase starts)

F2 Product Shell (Next.js apps, auth UI, provisioning, Universal Module Engine and SDK BL-MOD-01…10, entitlements) · F3 First Value (genuine industry operations in prioritized modules for the chosen vertical, cross-industry workspace, customer portal, one complete workflow, concurrency tests) · F4 Digital Workforce (gateway, tool registry, tier profiles, budgets, approvals, HR/SL/EN eval set) · F5 Reliability · F6 Learning (pgvector RAG, provenance) · F7 Expansion (sandbox, SDK-based module candidates) · F8 Scale · F9 Commercial (billing per OD-6; further modules and verticals by verified demand) · F10 Hardening.

## Product and operational risks to keep visible

R04 building too much at once → no fixed module count to chase (ADR-0011); build the engine once, then prioritized modules by verified demand. R05 inference cost → per-tenant budgets and deterministic T1 first. R06 HR/SL quality → evaluation set before any model is approved. R09 shared failure domains → F8. R11 no market validation → owner discovery work in parallel with F1–F3. R12 vendor lock-in → adapters at every external boundary. R14 single-developer dependency → this repository's docs, handoff, and tests are the mitigation.
