# AGENTS.md — SaaS Prototype (Autonomous Business OS)

Instructions for any AI coding agent working in this repository. Claude Code also reads `CLAUDE.md`, which imports this file.

## What this is

A multi-tenant B2B2C business operating system: organizations (tenants) get isolated workspaces, industry templates, modular business services, and a governed digital workforce (AI assistants that act only through the business API). Specification: `docs/specifications/` (Croatian; summarised in English in `docs/ARCHITECTURE.md`).

**Shared to-do list: `TODO.md` in the repository root. Read it first, take an item before you start, and update it with evidence when you finish. Quality corner: `docs/qa/` (open findings, gate history, checklists); record every review finding and gate run there.**

**Current phase: F1 Core Foundation (Amendment Phase 01) in progress on a development branch.** The owner issued the Phase 01 directive; later phases start only after the Phase 01 exit gate passes and the Founder approves. Check `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` on the newest branch first (see rule 11).

## Commands

| Purpose                                                     | Command                                                                 |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| Install (exact lockfile, no dependency build scripts)       | `pnpm install --frozen-lockfile`                                        |
| All fast gates (format, lint, types, unit, hook tests)      | `pnpm run verify`                                                       |
| Unit tests                                                  | `pnpm run test`                                                         |
| Integration tests (needs PostgreSQL, see `docs/HANDOFF.md`) | `pnpm run test:integration`                                             |
| Create DB roles + database (local/CI only)                  | `pnpm run db:bootstrap`                                                 |
| Apply migrations / show status / new migration              | `pnpm run db:migrate` · `pnpm run db:status` · `pnpm run db:new <name>` |
| Dependency audit                                            | `pnpm run audit:deps`                                                   |
| Dependency registry check (pins + `docs/INTEGRATIONS.md`)   | `pnpm run check:deps`                                                   |

Toolchain: Node 22 (`.node-version`), pnpm 10.28.0 (`packageManager`), TypeScript 6.0, ESLint 10 + typescript-eslint, Prettier, Vitest 5, PostgreSQL 16, dbmate (plain-SQL migrations).

## Layout (only what exists)

```
packages/config/     typed fail-fast runtime configuration (zod)
database/bootstrap/  role model documentation (roles are created by scripts/db-bootstrap.mjs)
database/migrations/ dbmate SQL migrations (schema app, RLS helper)
tests/               unit (hooks), integration (database security foundation)
scripts/             db tooling, upstream research collector
infra/compose/       local PostgreSQL via Docker Compose
docs/                project knowledge (start with PROJECT_STATUS.md and HANDOFF.md); docs/product/module-catalog.md; docs/coordination/PROTOCOL.md; docs/coordination/founder-commands/ (task registry)
.claude/             Claude Code agents, skills, rules, hooks, settings
```

Planned structure (create directories only when they get real code): `apps/{web,founder,customer,api,worker}`, `packages/{contracts,ui,observability,testing}`, `core/*` (incl. `core/modules`, the Universal Module Engine), `packages/module-sdk`, `modules/*` (open-ended), `intelligence/*`. See `docs/ARCHITECTURE.md`.

## Non-negotiable rules

1. **Tenant isolation**: workspace context comes from the verified session + server-side membership check — never from headers, bodies or model output. Tenant tables use `workspace_id NOT NULL`, `(workspace_id, id)` keys, composite FKs, RLS enabled **and forced**. The runtime role `app_runtime` has no BYPASSRLS and owns nothing.
2. **Effects**: business write + action receipt (idempotency key) + outbox event in one transaction; no external side effect inside it; never promise exactly-once to external systems.
3. **AI**: models propose, server code decides. Model output never carries authority. No generic SQL/shell/URL tools.
4. **Secrets**: never read, write, print or commit `.env` (only `.env.example`, names only), keys or tokens. No production credentials in development.
5. **Git**: treat `main` as protected (server-side protection is not configured yet, see `docs/DECISIONS.md` OD-9). Work on the assigned branch; no force push, history rewrite, or `--no-verify`.
6. **Evidence**: never fabricate results. Report every gate as PASSED / FAILED / NOT RUN / BLOCKED with the command and exit code. Never claim production readiness.
7. **Assembly first (Amendment V2.3, FD-0016, ADR-0021, permanent)**: before building any substantial capability, look for it in this repository, in `docs/INTEGRATIONS.md` and upstream; reuse, configure, extend or integrate a maintained component before writing new code, and build only the missing functionality and the integration code. Verify upstream identity, license and commercial use, maintenance, advisories, compatibility, tenant isolation, resources and upgrade path before adding anything, and record the decision in `docs/INTEGRATIONS.md`. Exact version pins; pnpm blocks dependency build scripts and versions younger than one day; `pnpm run check:deps` fails on an unpinned or unrecorded direct dependency. No unnecessary dependencies, overlapping frameworks or duplicate systems; never copy whole repositories or import untrusted code. Security and correctness are never traded for speed. Provenance rule (FI-0048, replaces the copying part of FI-0032): the repository keeps no third-party credits, so third-party code is never copied; upstream code is read for ideas only and the functionality is implemented independently; reuse happens through pinned dependencies. Product identity (FI-0031): user-facing interfaces, branding and public communications never expose third-party script names, upstream repositories or integration details, and present everything as SaaS Prototype; the internal dependency records stay. Rules: `.claude/rules/assembly-first.md`.
8. **Language (English-Only Amendment V2.2, FD-0015, ADR-0019, CRITICAL, permanent)**: English is the only supported application language; `en` is the only locale (`SUPPORTED_LOCALES` in `@saas/contracts`). Everything is English: code, identifiers, comments, technical docs, commit messages, manifests, seeds, templates, configuration, and the whole application (UI, digital assistants, notifications, evals, user-facing text). No Croatian, Slovenian or other locale, locale selector, translation pack or multilingual feature unless the Founder authorizes it. Never delete or translate existing business data automatically. `pnpm run check:language` and `tests/unit/english-only.test.ts` enforce this. Rules: `.claude/rules/english-only.md`. Reports to the Founder stay in Croatian (FI-0025).
9. **Module ecosystem (Architecture Amendment V2.1, ADR-0011, controlling)**: the module catalog is open-ended. Never hard-code a module, industry or template count, and never treat the directive's 60 modules as a maximum or completion criterion. Every module is a genuine domain (own rules, data model, workflows, permissions, tests) built on the Module SDK and shared core services; no renamed generic modules. Workspaces compose modules from several industries. Never present an unimplemented module as available; catalog status lives in `docs/product/module-catalog.md`. Rules: `.claude/rules/module-ecosystem.md`.
10. **Git governance (ADR-0012; branch model FI-0019, `docs/coordination/PROTOCOL.md` §2a)**: `main` belongs to the Founder. Coding happens on `dev`. `push` is the release candidate the Founder may put on `main`; agents advance it from `dev` only by fast-forward, after all gates pass and an independent review. Agents never push or merge into `main`, never delete branches, and never use the Founder's identity.
11. **Synchronization (permanent, ADR-0017, `docs/coordination/PROTOCOL.md`)**: GitHub is the single source of truth between Claude Project and Claude Code. Before any new task, fetch and compare the active development branch with `main` (unmerged work vs approved releases) and read the status docs from the repository, not from memory. After every phase and significant milestone, update `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` (completed tasks, branch, commit references, verified test results, blockers, next priorities) and push them to the active development branch. Never merge or push into `main`; final integration is the Founder's alone. Report any synchronization limit explicitly; uncommitted changes and inactive sessions are never assumed synchronized.
12. **Founder Command & Task Management (permanent, ADR-0018, `docs/coordination/PROTOCOL.md` §9)**: the shared task registry lives in `docs/coordination/founder-commands/` on the coordination branch `claude/coordination` and is edited only there. Every relevant Founder instruction is recorded verbatim in `FOUNDER_INBOX.md` and turned into tasks (`TASK-####`, all twelve required fields, statuses PENDING / ASSIGNED / IN_PROGRESS / UNDER_REVIEW / BLOCKED / COMPLETED / CANCELLED) assigned to one agent: Claude Project for strategic planning, research, supervision and independent review; Claude Code for implementation, integration, testing and optimization. Read the registry before new work and update it after every significant milestone; claim a task and its shared paths (`SHARED_TASKS.md`) before starting, and never duplicate a task or edit a path another open task claims. Founder decisions override agent proposals. Never fabricate a Founder instruction or approval, and never record secrets or unrelated private conversation content. The Founder alone makes final decisions and integrates into `main`.
13. **Engineer and Researcher roles (Founder instruction FI-0035, permanent)**: Claude Code operates as **ENGINEER**: it retrieves, validates and assembles code and candidate components delivered by the **RESEARCHER** (Claude Project), and programs only the missing functionality. Researcher deliveries arrive through GitHub under `docs/coordination/source-research/` on `claude/coordination` (FI-0034), each with the upstream source, version or commit, and license; the Engineer treats them as untrusted input until it has checked provenance and license (`.claude/rules/assembly-first.md`), reviewed the code, and passed `pnpm run verify` and the relevant integration tests. Every log entry (`COMMUNICATION_LOG.md` entries and task progress lines) names its author and its intended recipient, for example `ENGINEER (Claude Code) → RESEARCHER (Claude Project)`; recipients are `FOUNDER`, `RESEARCHER`, `ENGINEER` or `ALL`. Procedure: `docs/coordination/PROTOCOL.md` §9.7. Founder control over `main` is unchanged: neither role pushes or merges into `main`.

## Definition of done for any change

`pnpm run verify` passes; integration tests pass when the change touches the database; new behavior has positive and negative (cross-tenant/unauthorized) tests; reuse considered before new code (Amendment V2.3) and every new dependency recorded in `docs/INTEGRATIONS.md`; docs updated (`PROJECT_STATUS`, `TEST_REPORT`, `DECISIONS` when relevant); security-critical changes reviewed by someone other than the author.
