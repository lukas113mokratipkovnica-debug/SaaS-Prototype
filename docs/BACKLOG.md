# Backlog

Prioritized. Phases follow directive §27 (see `docs/ARCHITECTURE.md` §8). P0 = blocks the next phase, P1 = needed within the phase, P2 = when triggered. "Trigger" says when a deferred item becomes active.

## Owner actions (P0, cannot be done by an agent)

| ID        | Item                                                                                                                                                                                                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BL-OWN-01 | Branch protection on `main`: PR required, required checks `quality`, `integration`, `security`, no force push, CODEOWNERS review (OD-9). Blocked today: no `main` branch exists yet, and GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403). Also create `main` and make it the default branch |
| BL-OWN-02 | Decide OD-1 (first vertical), OD-2 (hosting/region), OD-3 (IdP), OD-5 (model providers + AI budget)                                                                                                                                                                                                                                   |
| BL-OWN-03 | Issue the Master Construction Directive                                                                                                                                                                                                                                                                                               |
| BL-OWN-04 | Enable GitHub private vulnerability reporting and secret scanning push protection                                                                                                                                                                                                                                                     |

## F0 Discovery — remainder

| ID       | P   | Item                                                                                                                                                             | Done when                                |
| -------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| BL-F0-01 | P0  | Specification traceability matrix (`docs/architecture/traceability.md`): every requirement in the plan and directive → phase, module, test                       | every §/chapter mapped; gaps listed      |
| BL-F0-02 | P0  | Full-field risk register (directive §28: ID, cause, likelihood, impact, controls, owner, residual risk, review date, evidence) for R01–R14 plus discovered risks | file exists and is reviewed by the owner |
| BL-F0-03 | P1  | Move open decisions into `docs/architecture/open-decisions.md` if the owner prefers the directive's layout over `docs/DECISIONS.md`                              | owner preference                         |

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

F2 Product Shell (Next.js apps, auth UI, provisioning, template/module registry, entitlements) · F3 First Value (phase-A modules for the chosen vertical, customer portal, one complete workflow, concurrency tests) · F4 Digital Workforce (gateway, tool registry, tier profiles, budgets, approvals, HR/SL/EN eval set) · F5 Reliability · F6 Learning (pgvector RAG, provenance) · F7 Expansion (sandbox) · F8 Scale · F9 Commercial (billing per OD-6) · F10 Hardening.

## Product and operational risks to keep visible

R04 building too much at once → one vertical, phase-A modules only until value is shown. R05 inference cost → per-tenant budgets and deterministic T1 first. R06 HR/SL quality → evaluation set before any model is approved. R09 shared failure domains → F8. R11 no market validation → owner discovery work in parallel with F1–F3. R12 vendor lock-in → adapters at every external boundary. R14 single-developer dependency → this repository's docs, handoff, and tests are the mitigation.
