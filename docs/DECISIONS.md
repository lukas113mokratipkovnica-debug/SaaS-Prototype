# Decisions

Architecture Decision Records (short form). Status: Accepted / Proposed / Open. A new ADR is added for every decision that is hard to reverse, adds a dependency or service, or changes a boundary.

## ADR-0001 — Modular TypeScript monolith (Accepted)

**Context:** §04–§05 and plan ch.04 prescribe one TypeScript codebase with Fastify, PostgreSQL, a separate worker, and an AI gateway. **Decision:** modular monolith; modules talk through interfaces and outbox events; no microservices until a measured need. **Consequences:** one deploy unit, simple transactions; module boundaries must be enforced by lint rules and review (BL-ARC-02).

## ADR-0002 — PostgreSQL + outbox first; Temporal/NATS on need (Accepted)

**Context:** plan diagram shows Temporal, NATS and Qdrant; the directive lists Temporal as "workflow authority" among upstream candidates but also says to start simple and introduce components on need (inconsistency I-8). **Decision:** PostgreSQL transactional outbox + worker with leases; pgvector for the first RAG. **Revisit when:** workflows need durable timers across days with complex compensation, or event throughput exceeds what one database comfortably handles (measured).

## ADR-0003 — Directive §05 repository layout (Accepted)

Directive layout wins over plan ch.26 (I-2). Directories are created only when they hold real code, so the tree never contains empty placeholders.

## ADR-0004 — dbmate plain-SQL migrations; plain `pg` query layer (Accepted)

**Decision:** dbmate 2.38.2 runs plain SQL migrations (RLS, policies, grants and functions are first-class SQL, no ORM translation). It runs as `app_migrator` from `DATABASE_MIGRATION_URL`; the application never migrates. **Query layer (resolved in F1):** plain `pg` 8.23.1 behind `packages/db`, with parameterized SQL and Zod parsing of rows at the module boundary. Drizzle was rejected for now: the security-critical part is per-transaction context (`set_config(..., true)`) and explicit transactions, which an ORM would hide; plain SQL keeps every query visible to review and to RLS tests, and adds no dependency. **Revisit when:** query volume makes hand-written row parsing a measurable maintenance cost.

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

The directive asks for Croatian communication; the owner's bootstrap instruction is English and has higher precedence (I-7). Code, docs, and commits are English. Superseded for the UI by FD-0014 (2026-12-09): the whole application is English only; reports to the Founder stay in Croatian (FI-0025). Made permanent by ADR-0019 (Amendment V2.2).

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

**Context:** `docs/specifications/SaaS_Prototype_Git_Identity_Update.txt` (I-12). **Decision:** `main` is the official default and protected branch. Claude sessions and agents work only on development branches (`claude/*` or feature/fix/infra/research branches), push only there, and may open pull requests into `main`. Claude never commits, merges or pushes to `main`, never rewrites history, and never uses the Founder's identity: Claude-authored commits keep the `Claude <noreply@anthropic.com>` identity so authorship stays accurate. After each verified phase the Founder reviews and integrates into `main` with his own verified Git identity. These rules apply to agents, skills, hooks and CI/CD. **State on 2026-12-09 (checked with `gh api repos/{owner}/{repo}`):** `main` is the repository's default branch; PR #1 (amendment) and PR #2 (F0 hardening) were merged into it by the Founder. Branch protection is still unavailable (OD-9).

## ADR-0013 — Tenancy keys and transaction-local database context (Accepted)

**Context:** tenant = commercial boundary, workspace = operational boundary; isolation must not depend on application code alone. **Decision:** tenant-scoped tables carry `tenant_id` and `workspace_id`, keyed `(workspace_id, …)`, with a composite foreign key to `workspaces (tenant_id, id)` so a row cannot pair one tenant with another tenant's workspace. RLS is enabled and forced on every table except the global authorization catalog. Policies read transaction-local settings set by `packages/db` after the server-side membership check: `app.workspace_id`, `app.tenant_id`, `app.user_id`, plus narrow lookup keys used before a user or workspace is known (`app.session_token_hash`, `app.invitation_token_hash`, `app.auth_issuer`/`app.auth_subject`). Each lookup key only reveals the single row matching a secret hash or the verified identity. Unset means deny. Primary keys are generated by the application, so no `INSERT … RETURNING` needs to pass a SELECT policy. **Consequences:** every query runs inside `withContext`; RLS is the backstop, and server-side authorization remains the primary check (ADR-0015).

## ADR-0014 — Identity: standard OIDC, server-side sessions, provider-agnostic (Accepted; provider Open)

**Context:** the production IdP is an owner decision (ADR-0005, OD-3). F1 still needs real login. **Decision:** the API is an OIDC relying party using openid-client (authorization code + PKCE, `state` and `nonce`, discovery). Users are linked by verified `(issuer, subject)`, never automatically by e-mail. Sessions are server-side: the cookie holds a random opaque token; the database stores only its SHA-256, with idle and absolute expiry and revocation (logout, revoke-all, deactivation). Cookies are `HttpOnly`, `Secure` outside local, and `SameSite=Lax`; state-changing requests need a CSRF token bound to the session plus an `Origin` check. Login and API routes are rate limited. For local development and tests, a dev-only IdP (oidc-provider) runs on loopback; it is never part of a deployed build. **MFA:** step-up is enforced from the ID token's `amr`/`auth_time` for privileged routes (platform support access). The dev IdP has no real second factor, so **real MFA is BLOCKED** until the production IdP is chosen; privileged routes fail closed without an MFA claim. Tests that exercise the step-up path use a test-only claim and say so.

## ADR-0015 — Authorization: role catalog, deny by default, scoped founder access (Accepted)

**Decision:** permissions are checked in server code (`core/authorization`) against a static role→permission catalog. The catalog is mirrored in `app.roles`/`app.permissions`/`app.role_permissions`, and a test keeps the two equal. Workspace roles: owner, manager, shift_lead, operator, customer, service_agent (one active role per member). Platform roles: `platform_admin`, which grants no tenant data access by itself, and `support_readonly`, which exists only through a support access grant. Anything not explicitly permitted is denied. Role changes cannot escalate: an actor can grant only roles ranked below their own (owner may grant owner), and the last active owner cannot be removed. Founder/support access is a separate record, not a membership: a reason, read-only, at most 4 hours, MFA step-up, and audited on open and on every use. Every decision records a `policy_version`. Agents (service identities) act only through the same API and permissions.

## ADR-0016 — Transactional outbox, idempotency receipts, worker role (Accepted)

**Decision:** a business write, its audit event, its outbox event and (for idempotent commands) its action receipt commit in one transaction. The worker, connecting as `app_worker`, claims pending events with `FOR UPDATE SKIP LOCKED`, a lease (`claimed_until`, `claim_token`) and capped exponential backoff; it marks them `published` or, after the retry limit, `dead`. Delivery is at least once; consumers deduplicate through `processed_events (workspace_id, consumer, event_id)` in the same transaction as their effect. `app_worker` may read the outbox across workspaces and update only delivery-state columns; it cannot read identity, membership or audit data. For consumer effects it sets workspace context from the event row. Idempotency receipts are keyed `(workspace_id, actor_id, idempotency_key)` and store a request hash: a replay with the same hash returns the stored response, and a different hash returns 409. Exactly-once delivery to external systems is never promised.

## ADR-0017 — Project synchronization protocol: GitHub is the single source of truth (Accepted, permanent)

**Context:** `docs/specifications/SaaS_Prototype_Project_Synchronization_Protocol.txt` (owner instruction, 2026-12-09). Claude Project (planning and review) and Claude Code (implementation) share no memory; cloud sessions are ephemeral. **Decision:** the GitHub repository is the only shared state. Every task starts by fetching and comparing the active development branch with `main` (approved releases) and reading the status documents from the repository. After every phase and significant milestone Claude Code updates `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` (completed tasks, branch, commit references, verified test results, blockers, next priorities) and pushes them to the active development branch. Coordination uses GitHub issues and PR comments (REST API). `main` is never pushed to or merged into by Claude (ADR-0012). Unpushed work and inactive sessions are never assumed synchronized; every limit is reported. Procedure: `docs/coordination/PROTOCOL.md`; rules: `AGENTS.md` rule 11, `CLAUDE.md`. **Consequences:** status docs are written for a reader with no conversation context; a milestone is not done until it is pushed.

## ADR-0018 — Founder Command Center: shared task registry on a coordination branch (Accepted, permanent)

**Context:** `docs/specifications/SaaS_Prototype_Founder_Command_Protocol.txt` (Founder instruction, 2026-12-09). Several agents and sessions work in parallel: Claude Project, this Claude Code session, and a Phase 03 session. They need one record of what the Founder asked, who does what, and who edits which files.

**Decision:**

- **Where:** a registry in `docs/coordination/founder-commands/` (inbox, task files per role, completed, blocked, communication log, decisions), on the dedicated branch `claude/coordination`.
  - The branch is based on `main` and holds documentation only, so it carries no unreviewed code.
  - The registry has one writer branch. Development branches merge it and never edit it, so merges never conflict.
- **What gets recorded:**
  - Founder instructions verbatim (`FI-####`).
  - Tasks with the twelve required fields and the seven statuses (`TASK-####`).
  - Founder decisions (`FD-####`) and log entries (`CL-####`).
  - IDs are never reused.
- **Roles:** Claude Project plans, researches, supervises and reviews. Claude Code implements, integrates, tests and optimizes.
- **Security-critical work** stays UNDER_REVIEW until someone other than its author has reviewed it (consistent with `.claude/rules/security-boundaries.md`).
- **File conflicts** are prevented by a claim table in `SHARED_TASKS.md`.
- **Founder authority:** agents never fabricate Founder instructions or approvals. Other agents' reports about the Founder are logged as unverified. Founder decisions override agent proposals.
- **Main and issues:** `main` stays the Founder's (ADR-0012). GitHub Issues may supplement the registry, and the registry stays the record.
- Procedure: `docs/coordination/PROTOCOL.md` §9. Rules: `AGENTS.md` rule 12, `CLAUDE.md`.

**Consequences:**

- Every Founder instruction leads to a registry commit on `claude/coordination`.
- Development sessions merge that branch at start and after updates.
- Claude Project may be read-only, so its updates are transcribed with their source cited.

## ADR-0019 — English is the only application language (Accepted, permanent)

**Context:** the Founder's English-Only Amendment V2.2 (`docs/specifications/SaaS_Prototype_English_Only_Amendment_V2_2.txt`, FI-0026, FD-0015) corrects the earlier specifications, which asked for a Croatian/Slovenian/English UI, assistants and evals. It applies permanently to all phases.

**Decision:**

- `en` is the only supported locale. The contract is `SUPPORTED_LOCALES = ['en']`, `DEFAULT_LOCALE` and `LocaleSchema` in `@saas/contracts`. The API sends `Content-Language: en` on every response.
- User-facing interfaces, digital assistants, notifications, templates, module manifests, seeds, configuration, code and technical documentation are English. No locale selector, translation pack or multilingual feature is added unless the Founder authorizes it.
- Assistants answer in English. A non-English user message is still processed, and the answer is English.
- Historical specifications are kept unchanged. Their conflicting passages are listed as superseded in `docs/specifications/README.md` (I-14).
- Existing business data, customer content, legal records, licenses and third-party material are never deleted or translated automatically. A schema that allowed other locales is narrowed with a constraint that applies to new rows only (`NOT VALID`), so stored rows are preserved.
- Reports to the Founder stay in Croatian (FI-0025). They are not application content.

**Enforcement:** `pnpm run check:language` (`scripts/check-english-only.mjs`) scans every tracked file for Croatian or Slovenian locale codes, letters and language requirements. `tests/unit/english-only.test.ts` runs the same scan in `pnpm run verify` and pins `SUPPORTED_LOCALES` to `['en']`. `tests/integration/api-http.test.ts` checks the `Content-Language` header. A line that must keep such text on purpose carries `english-only: allow <reason>`.

**Consequences:** ADR-0010 and FD-0014 are refined by this decision. The template "locale" setting covers date, number and currency formats and the time zone, not the language.

## ADR-0020 — Universal Module Engine: SDK, registry, installations, entitlements, provisioning (Accepted)

**Context:** Phase 02 V2.1 directive (FI-0015, FI-0029), started by FI-0028. F3 already built ten modules against draft contracts in `modules/kernel` (`ModuleManifestDraft`, a test-only `EntitlementGate`, a static permission table). The directive says to audit and integrate work that is ahead of the phase, not rebuild it. Plan: `docs/plans/f2/PLAN.md`.

**Decision:**

1. **Baseline.** F2 is built on `dev` after merging F3 (`a455202`). The F3 modules are the representative modules. F2 replaces the kernel drafts in place: one manifest schema, one registry, one entitlement gate.
2. **Packages.**
   - `packages/module-sdk`: the versioned manifest schema, configuration schema language, semantic versions and ranges, JSON Schema export and conformance helpers. It depends on zod, semver (npm's range implementation, reused under ADR-0021 instead of a hand-written parser) and the F1 role catalog (`@saas/authorization`).
   - `core/modules`: registry reads, the dependency resolver, installation lifecycle, entitlements and quotas, and the production `EntitlementGate`.
   - `core/provisioning`: the provisioning saga.
3. **The registry is platform data.**
   - Taxonomy, module definitions and versions, templates and plans hold no tenant data. Like the F1 role catalog, these tables have no row-level security. `app_runtime` gets `SELECT` only.
   - Only the registration pipeline writes them (`registry:sync`, run as `app_migrator` by the release pipeline, CI or locally). It validates every manifest of the first-party module packages in this repository and records a release row.
   - A registered version is immutable: re-registering it with a different manifest digest is refused.
   - Adding a module means a package plus one entry in the composition root. No core registry logic changes.
4. **Catalog status.**
   - ADR-0011 vocabulary: `proposed`, `in_development`, `tested`, `available`, `deprecated`, `retired`, plus a separate `blocked` flag with a reason. Directive names map as planned = proposed and testing = tested.
   - Catalog status and per-workspace installation status are separate state machines.
   - Tenants can activate `available` modules. `tested` modules activate only under a plan with the pre-release entitlement, which is the directive's "beta" (`docs/product/module-catalog.md`). Nothing else ever activates.
5. **Installation lifecycle.**
   - States: `installing`, `active`, `disabled`, `failed`, `retired`.
   - Per-workspace installation runs no DDL. Schema migrations are platform-wide, additive dbmate migrations.
   - Installing applies the configuration defaults with tenant overrides, the approved permission grants and the module's idempotent install hook, then the health check.
   - Activation is idempotent under the installation row lock, with history rows, an action receipt, audit and outbox in the same transaction.
   - An update is additive and keeps tenant overrides. Disabling stops execution and keeps data. Retirement keeps data.
6. **Permissions.**
   - A manifest declares permission keys, requested default grants per role and the roles a permission may ever be assigned to. It never grants anything itself.
   - The pipeline rejects requests above a role's ceiling: customers get only own-data scopes, `support_readonly` only read scopes, and sensitive scopes are never defaulted below manager.
   - Grants exist only per active installation and are enforced server-side at API and tool boundaries.
7. **Entitlements and quotas.**
   - Plans are platform data. A tenant holds one subscription to a plan; overrides are per tenant. No live billing (F9).
   - Count quotas (workspaces, active modules, staff profiles) are checked under the tenant subscription row lock. Usage quotas use a conditional atomic update.
   - No catalog-size constant exists anywhere (ADR-0011).
8. **Provisioning.**
   - One run per (owner, registration key). Tenant and workspace identifiers are allocated once at run creation.
   - Each step runs in its own transaction under the run row lock and records its completion with its effects, so retries and concurrent requests never duplicate rows.
   - A retry budget applies. A failed or incomplete workspace is not `active`, so F1's `resolveActor` refuses it.
   - Assistant profiles (F4) and the memory namespace (F6) are ports. Without their adapter the step is recorded as not available with a reason, never faked.
9. **UI.** Next.js shell after dependency verification (`docs/INTEGRATIONS.md`). English only (ADR-0019): no localization layer.
10. **Numbering.** F2 ADRs use ADR-0020–ADR-0029. F2 migrations use timestamps `20261210000000`–`20261219235959`.

**Consequences:**

- F3 modules change from draft manifests to SDK manifests, and from the fixture gate to the production gate.
- `dev` can promote to `push` only after F2 and the F3 HTTP adapters are independently reviewed.
- F4 (`project-dev-2`) adopts the assistant-profile port when it merges `dev`.

## ADR-0021 — Assembly-first development and selective code integration (Accepted, permanent)

**Context:** Architecture Amendment V2.3 (FI-0030, FD-0016), the product-identity instruction (FI-0031) and the Selective Code Integration Policy (FI-0032, FD-0017), all from the Founder on 2026-12-09. Texts: `docs/specifications/SaaS_Prototype_Reuse_First_Amendment_V2_3.txt`, `SaaS_Prototype_Selective_Code_Integration_Policy.txt`.

**Decision:**

1. Before building any substantial capability, check the repository, `docs/INTEGRATIONS.md` and maintained upstream components. In order of preference: reuse or extend what we have; configure or integrate a component; copy only the needed portion of permissively licensed code into our codebase; build the missing part. Write down why the chosen option wins.
2. Copy versus dependency: copy small, self-contained code; keep pinned dependencies for frameworks, parsers, drivers, cryptography and protocol clients, which need upstream security fixes. Copyleft or unlicensed code is never copied; the feature is implemented independently.
3. Every direct dependency is an exact pin with a row in `docs/INTEGRATIONS.md`. `pnpm run check:deps` and `tests/unit/dependency-registry.test.ts` (part of `pnpm run verify`) enforce this. Copied code carries a short provenance header and an entry in `THIRD_PARTY_NOTICES.md`.
4. The product (UI, assistants, notifications, branding, public communications) never names third-party components or upstream repositories unless the law requires it. License notices, copyright attribution and internal provenance records are always kept.
5. Rules: `.claude/rules/assembly-first.md`; AGENTS.md rule 7; every project agent and the `open-source-research`, `feature-construction` and `architecture-review` skills.

**Amendment (2026-12-10, Founder instruction FI-0048, provenance rule):** the repository keeps no third-party credits. Items 1–4 change accordingly: third-party code is never copied (only read for ideas, then implemented independently), `THIRD_PARTY_NOTICES.md` and copied license texts are removed, and reuse happens through pinned dependencies, which carry their own licenses inside the installed package. The F5 code that had adapted portions (retry backoff, alert routing config) was rewritten independently.

**Consequences:** the earlier "reuse first, build what's missing" policy now has a check. Introducing it found 21 direct development dependencies that were installed but not recorded; they are now in `docs/INTEGRATIONS.md`. F2 work follows the reuse assessment in `docs/plans/f2/PLAN.md`. Security, tenancy, English-only, governance and the open module catalog are unchanged.

## Open decisions for the human owner

Nothing below was invented; each needs an owner answer before the phase that depends on it.

| #    | Decision                                                                                                  | Needed by                    | Notes                                                                                                                                                                                                                                                                                                   |
| ---- | --------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OD-1 | First vertical (industry template) and the representative modules that prove the module engine (ADR-0011) | F2 (engine demo) / F3        | Spec gives examples but no choice; no market validation exists (R11). Workspaces are composable, so this sets order, not a limit                                                                                                                                                                        |
| OD-2 | Hosting provider and region (EU data residency)                                                           | F1 deploy / F9               | Affects GDPR posture, IdP, backups                                                                                                                                                                                                                                                                      |
| OD-3 | Identity provider (ADR-0005)                                                                              | before first external user   | F1 is provider-agnostic OIDC with a dev-only IdP (ADR-0014). Real MFA is BLOCKED until this is decided                                                                                                                                                                                                  |
| OD-4 | Query layer (ADR-0004)                                                                                    | resolved                     | Resolved in F1: plain `pg` behind `packages/db` (ADR-0004)                                                                                                                                                                                                                                              |
| OD-5 | Model providers for development and production; monthly AI budget                                         | F4                           | R05 inference cost                                                                                                                                                                                                                                                                                      |
| OD-6 | Pricing and plans                                                                                         | F5                           | billing upstream (Lago AGPL vs Stripe Billing) depends on it                                                                                                                                                                                                                                            |
| OD-7 | RPO/RTO and SLOs                                                                                          | before first external tenant | directive proposes RPO ≤ 15 min, RTO ≤ 4 h for the core API, plus one full restore drill; owner confirms. pgBackRest candidate                                                                                                                                                                          |
| OD-8 | Jurisdictions and legal review (GDPR, EU AI Act, licensing of Qwen3.8-2.4T "other" license)               | before production data       | R10                                                                                                                                                                                                                                                                                                     |
| OD-9 | Branch protection and required checks on `main`                                                           | now                          | `main` is the default branch (ADR-0012). Protection is BLOCKED: GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403). Options: upgrade the plan, make the repository public, or accept review-by-convention (current state: convention plus guard hooks, ADR-0017) |
