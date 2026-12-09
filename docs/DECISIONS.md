# Decisions

Architecture Decision Records (short form). Status: Accepted / Proposed / Open. A new ADR is added for every decision that is hard to reverse, adds a dependency or service, or changes a boundary.

## ADR-0001 — Modular TypeScript monolith (Accepted)

**Context:** §04–§05 and plan ch.04 prescribe one TypeScript codebase with Fastify, PostgreSQL, a separate worker, and an AI gateway. **Decision:** modular monolith; modules talk through interfaces and outbox events; no microservices until a measured need. **Consequences:** one deploy unit, simple transactions; module boundaries must be enforced by lint rules and review (BL-ARC-02).

## ADR-0002 — PostgreSQL + outbox first; Temporal/NATS on need (Accepted)

**Context:** plan diagram shows Temporal, NATS and Qdrant; the directive lists Temporal as "workflow authority" among upstream candidates but also says to start simple and introduce components on need (inconsistency I-8). **Decision:** PostgreSQL transactional outbox + worker with leases; pgvector for the first RAG. **Revisit when:** workflows need durable timers across days with complex compensation, or event throughput exceeds what one database comfortably handles (measured).

## ADR-0003 — Directive §05 repository layout (Accepted)

Directive layout wins over plan ch.26 (I-2). Directories are created only when they hold real code, so the tree never contains empty placeholders.

## ADR-0004 — dbmate plain-SQL migrations; query layer pending (Accepted / Open)

**Decision:** dbmate 2.38.2 runs plain SQL migrations (RLS, policies, grants and functions are first-class SQL, no ORM translation). It runs as `app_migrator` from `DATABASE_MIGRATION_URL`; the application never migrates. **Open:** query layer for F1, Drizzle (Apache-2.0) vs plain `pg` with typed helpers. Decide at F1 start with a spike that proves RLS context-setting inside transactions.

## ADR-0005 — Identity provider (Open)

Candidates: Keycloak (Apache-2.0, self-hosted) vs a managed OIDC provider. Requirement regardless: OIDC, server-side sessions, membership checked server-side per request. Owner decision needed (hosting and cost).

## ADR-0006 — Zod as the single schema language (Accepted)

Spec says pick one of Zod/TypeBox. Zod 4 is already used for configuration; Fastify integrates through a type provider. TypeBox rejected to avoid two schema systems.

## ADR-0007 — Supply-chain tooling (Accepted)

gitleaks (secrets, local + CI), actionlint (workflows), `pnpm audit` (advisories), Dependabot (updates; Renovate rejected — AGPL self-hosted or an extra GitHub app). pnpm `allowBuilds: {}` + `strictDepBuilds` (no dependency install scripts) and `minimumReleaseAge: 1440` (no versions younger than one day). Actions pinned by full commit SHA. SBOM (syft) and OSV/semgrep are backlog items.

## ADR-0008 — No project `.mcp.json` (Accepted)

Context7 is an account connector and Playwright a plugin MCP in this environment. A project `.mcp.json` would register duplicate servers. Revisit if a project-specific MCP server (e.g. a read-only database inspector) is needed.

## ADR-0009 — TypeScript 6.0.3 pinned (Accepted)

TypeScript 7.0 exists, but typescript-eslint 8.75 supports `<6.1`. Upgrade when typescript-eslint supports 7.x.

## ADR-0010 — Reporting language (Accepted)

The directive asks for Croatian communication; the owner's bootstrap instruction is English and has higher precedence (I-7). Code, docs, and commits are English; UI is localized hr/sl/en.

## ADR-0011 — Universal, continuously extensible module ecosystem (Accepted, controlling)

**Context:** Architecture Amendment V2.1 (approved by the owner 2026-12-09, `docs/specifications/SaaS_Prototype_Architecture_Amendment_V2_1.txt`) supersedes every requirement that fixes the business module catalog at 60 modules (directive §18, §21; inconsistencies I-9…I-11). **Decision:**

1. No hard-coded catalog size, industry count or template count anywhere: not in code, schema, UI, tests, docs or prompts. The 60 directive modules are seed entries in `docs/product/module-catalog.md`, all `proposed`.
2. Build a **Universal Module Engine and Module SDK** inside the modular monolith (ADR-0001): versioned module registry, manifest specification, capability registry, dependency and compatibility resolution, configuration schemas, entitlement and quota enforcement, install/upgrade/disable/migrate/recover lifecycle, extension points. Modules are first-party code reviewed through the normal Git workflow; **no arbitrary third-party code runs with core or tenant privileges** (amendment §4). Any future third-party extension model needs its own ADR and sandbox design.
3. Installing or upgrading a module preserves tenant data and customizations; disabling stops execution but never silently deletes data; destructive migrations are not ordinary upgrades.
4. **Composable workspaces:** a workspace installs any compatible set of modules and templates from multiple industries. Module kinds: horizontal (shared), vertical (industry-specific), adapter (external integration). Tenant isolation rules (RLS, composite keys) apply unchanged to every module table.
5. **Genuine specificity:** a module is accepted only with its own domain rules, data model, workflows, permissions and tests (amendment §3). Modules that differ only in name or description are rejected at review.
6. **Module intelligence** uses the shared model gateway, orchestration and Policy Guard; no per-module model or process is required (amendment §6). Tier 1–5, permissions and autonomy stay independent axes.
7. **Catalog truth:** lifecycle status `proposed` / `in_development` / `tested` / `available` / `deprecated`, plus a separate `blocked` flag; status changes need the evidence listed in the catalog. Only `available` modules may be offered to tenants.
8. **Phases:** amendment §8 is mapped onto directive F0–F10 (`docs/ARCHITECTURE.md` §8). Phase 02 (F2) builds the engine and proves it with representative modules; Phase 03 (F3) builds genuine industry operations in prioritized modules. No phase attempts all modules.

**Consequences:** F2 grows (engine, SDK, manifest, lifecycle tests) and F3 depends on it. Acceptance criteria (amendment §9) become exit-gate evidence: a new module and a new template added through documented interfaces without core changes; two industries' modules coexisting in one workspace; install/upgrade/disable/migrate/recover tests; preserved data and customizations; cross-tenant and privilege-escalation negative tests; accurate catalog statuses. **Revisit when:** a third-party module marketplace is proposed (needs isolation design and a new ADR).

## ADR-0012 — Git governance: `main` protected, Founder integrates (Accepted)

**Context:** `docs/specifications/SaaS_Prototype_Git_Identity_Update.txt` (I-12). **Decision:** `main` is the official default and protected branch. Claude sessions and agents work only on development branches (`claude/*` or feature/fix/infra/research branches), push only there, and may open pull requests into `main`. Claude never commits, merges or pushes to `main`, never rewrites history, and never uses the Founder's identity: Claude-authored commits keep the `Claude <noreply@anthropic.com>` identity so authorship stays accurate. After each verified phase the Founder reviews and integrates into `main` with his own verified Git identity. These rules apply to agents, skills, hooks and CI/CD. **State on 2026-12-09:** `main` exists on the remote (same commit as `claude/model-opus-70bb9x`), but the repository's default branch is still `claude/model-opus-70bb9x` and branch protection is still unavailable (OD-9).

## Open decisions for the human owner

Nothing below was invented; each needs an owner answer before the phase that depends on it.

| #    | Decision                                                                                                  | Needed by                    | Notes                                                                                                                                                                                                                                                                                                                                                                                     |
| ---- | --------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OD-1 | First vertical (industry template) and the representative modules that prove the module engine (ADR-0011) | F2 (engine demo) / F3        | Spec gives examples but no choice; no market validation exists (R11). Workspaces are composable, so this sets order, not a limit                                                                                                                                                                                                                                                          |
| OD-2 | Hosting provider and region (EU data residency)                                                           | F1 deploy / F9               | Affects GDPR posture, IdP, backups                                                                                                                                                                                                                                                                                                                                                        |
| OD-3 | Identity provider (ADR-0005)                                                                              | F1                           |                                                                                                                                                                                                                                                                                                                                                                                           |
| OD-4 | Query layer (ADR-0004)                                                                                    | F1                           | spike decides                                                                                                                                                                                                                                                                                                                                                                             |
| OD-5 | Model providers for development and production; monthly AI budget                                         | F4                           | R05 inference cost                                                                                                                                                                                                                                                                                                                                                                        |
| OD-6 | Pricing and plans                                                                                         | F5                           | billing upstream (Lago AGPL vs Stripe Billing) depends on it                                                                                                                                                                                                                                                                                                                              |
| OD-7 | RPO/RTO and SLOs                                                                                          | before first external tenant | directive proposes RPO ≤ 15 min, RTO ≤ 4 h for the core API, plus one full restore drill; owner confirms. pgBackRest candidate                                                                                                                                                                                                                                                            |
| OD-8 | Jurisdictions and legal review (GDPR, EU AI Act, licensing of Qwen3.8-2.4T "other" license)               | before production data       | R10                                                                                                                                                                                                                                                                                                                                                                                       |
| OD-9 | Branch protection and required checks on `main`                                                           | now                          | `main` now exists (ADR-0012) but is not yet the default branch; making it the default is an owner action in repository settings. Protection is BLOCKED: GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403). Options: upgrade the plan, make the repository public, or accept review-by-convention. The owner switches the default branch to `main` |
