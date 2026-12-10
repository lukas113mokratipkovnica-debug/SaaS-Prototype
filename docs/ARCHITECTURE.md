# Architecture (English summary of the specification)

Source of truth: `docs/specifications/` (Croatian). This file is a working summary so sessions do not re-read the PDFs. When they conflict, the specification wins (precedence in `docs/specifications/README.md`). **Architecture Amendment V2.1 is the controlling requirement for catalog size, module architecture, workspace composition and phase alignment** (ADR-0011); it supersedes every fixed 60-module requirement. Section references: **plan ch.N** = Master Plan v2, **§N** = Master Development Prompt v2, **A-N** = Open Source Integration addendum.

**Detailed blueprint (design, awaiting Founder review):** `docs/architecture/AI_BUSINESS_AUTOMATION_BLUEPRINT.md` covers business automation primitives, governance split, placement and 3-zone anti-affinity, failover, fleet health, planned schema, provisioning pipeline, Founder Panel and QA plan. Every part is marked BUILT, PARTIAL, PLANNED or SIM.

## 1. What the product is

A multi-tenant B2B2C business operating system. An organization (tenant) gets one or more isolated workspaces, one or more composable industry templates, business modules from an **open-ended, continuously extensible catalog** (no fixed module, industry or template count; the directive's 60 modules are seed entries, see §10 and `docs/product/module-catalog.md`), and a governed **digital workforce**: AI assistants that act only through the same business API as humans, under explicit permissions, budgets and approval gates.

## 2. Three planes

| Plane                     | Who                | App (planned)   | Purpose                                                      |
| ------------------------- | ------------------ | --------------- | ------------------------------------------------------------ |
| Founder control plane     | platform owner     | `apps/founder`  | tenants, plans, templates, models, incidents, global policy  |
| Tenant business plane     | tenant staff       | `apps/web`      | operate the business: modules, workforce, approvals, reports |
| Customer experience plane | tenant's customers | `apps/customer` | bookings, orders, support, portal                            |

All three call `apps/api`. Long work runs in `apps/worker`.

## 3. Runtime shape (§04, §05, ADR-0001/0002)

- **Modular TypeScript monolith**: Fastify API + separate worker process, one PostgreSQL database. Modules communicate through in-process interfaces and outbox events, never through each other's tables.
- **AI gateway** (`intelligence/gateway`): the only path to any model. It handles routing by tier, budgets, structured output validation, redaction, and audit. Providers are behind an adapter. Development uses stub or small CPU models.
- **Introduce on measured need only**: Temporal (workflows), NATS (events), Qdrant (vectors), Valkey (cache), Kubernetes. PostgreSQL covers these until measurements say otherwise.

## 4. Tenancy and data authority (§09, rules in `.claude/rules/tenancy-and-data.md`)

- **Tenant = billing/legal boundary; workspace = operational boundary.** Every business row belongs to exactly one workspace.
- Tenant tables have `workspace_id uuid NOT NULL` and primary key `(workspace_id, id)`. Foreign keys are composite and include `workspace_id`, so cross-workspace references are impossible by construction.
- **RLS enabled and forced** on every tenant table. Policies compare against `app.current_workspace_id()` (implemented in `database/migrations/20261209120000_foundation.sql`).
- Workspace context is set per transaction with `set_config('app.workspace_id', $1, true)`. It comes from the verified session and a server-side membership check, never from headers, bodies, or model output.
- Roles: `app_migrator` owns the schema; `app_runtime` (application) owns nothing and has `NOSUPERUSER NOBYPASSRLS NOINHERIT`. Integration tests prove both (`tests/integration/database-roles.test.ts`).
- Each kind of data has one authoritative module. Others read through its interface or consume its events.

## 5. Effects, events and concurrency (§13, plan ch.07)

- **One transaction** contains: business write + action receipt (idempotency key, unique per workspace) + outbox row. No external call happens inside it.
- The worker publishes outbox rows at least once. Consumers are idempotent (inbox table / receipt check). Exactly-once delivery to external systems is never promised.
- **Event envelope** (§13): `event_id`, `type`, `schema_version`, `occurred_at`, `tenant_id`, `workspace_id`, `actor_type`, `actor_id`, `correlation_id`, `causation_id`, `aggregate_id`, `aggregate_version`, `trace_id`, minimal payload. Outbox publisher, dedup inbox, DLQ, replay tooling, retention, backpressure. Consumers are authenticated and authorized; the bus is never a global public stream. CloudEvents is the reference standard.
- **Leases with fencing tokens** for work claimed by workers and workforce members. A stale holder's write is rejected by token comparison in SQL.
- External calls are made after commit, with retries, timeouts, and a compensating path. Webhooks follow Standard Webhooks signing.

## 6. Digital workforce (§11–§15, plan ch.09–12)

- Five tiers (§11): T1 deterministic micro-operations (lookup, format, validation, routing; LLM only if needed), T2 communication/FAQ/customer conversation, T3 operational workflow and document coordination, T4 analytics/optimization/planning, T5 research/strategy/new-module candidates inside a sandbox. **No tier is a security authority. Tier, autonomy level, and permission set are independent axes.**
- Execution pipeline (§12): ingress → verified identity → tenant resolver → normalization → idempotency → task → routing → lease → minimal context → structured intent → schema validation → tool authorization → risk/approval → transaction + fencing → receipt + audit + outbox → checkpoint → response. The tool gateway reloads trusted context itself; approvals are bound to the hash of the concrete action, expire, and are single-use.
- **Models propose; server code decides and executes.** A tool is a typed business-API operation with a zod schema, a permission requirement, a risk class, and an approval policy. There are no generic SQL, shell, or URL-fetch tools.
- Model output never carries authority: tenant, role, approval, or lease come only from server state.
- Approval gates for money, external messages, deletion, permission changes. A workforce member cannot grant itself or another member permissions.
- Learning loop: proposals from feedback go through evaluation and human approval. No automatic self-modification in production.

## 7. Planned repository layout (directive §05, ADR-0003)

```
apps/{web,founder,customer,api,worker}
packages/{config,contracts,ui,observability,testing}
core/{identity,tenancy,policy,audit,billing,events,...}
core/modules/            Universal Module Engine: registry, manifests, lifecycle (ADR-0011)
packages/module-sdk/     Module SDK used by every business module
modules/<module>/        business modules, one directory per genuine domain (open-ended)
intelligence/{gateway,router,tools,evals,rag}
database/{bootstrap,migrations}
infra/{compose,...}
```

**Exists today:** `packages/config`, `database/`, `infra/compose`, `scripts/`, `tests/`. Other directories are created only when they hold real code.

## 8. Phases (directive §27, verbatim names; exit gates translated; aligned with Amendment V2.1 §8)

Amendment mapping (I-11): **Phase 01** = F0 + F1 (preserve and verify the security and platform foundation) · **Phase 02** = F2 (universal workspace engine, extensible catalog, Module SDK, composable templates, demonstrated with representative modules) · **Phase 03** = F3 (genuine industry-specific operations in prioritized modules, validated end to end) · **Phase 04** = F4 (module-aware assistants, scoped tools, model routing, knowledge) · **Phases 05–10** = F5–F10, applied to the extensible ecosystem. No phase implements every conceivable module.

| Phase                | Mandatory delivery (abridged)                                                                                                                                                        | Exit gate                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F0 Discovery         | PDF traceability, inventory, repo audit, baseline, research, ADRs, risk register                                                                                                     | real scope and dependencies established                                                                                                                                       |
| F1 Foundation        | repo/toolchain, core API, DB migrations, identity, tenancy, roles, audit, outbox                                                                                                     | isolation and authorization pass negative tests                                                                                                                               |
| F2 Product Shell     | landing, auth UI, founder/tenant shell, provisioning, Universal Module Engine + SDK, manifest spec, template/module registry, module lifecycle, entitlements, representative modules | two isolated workspaces created automatically without duplication; a new module and a new template added without core changes; install/upgrade/disable/migrate/recover tested |
| F3 First Value       | genuine industry operations in prioritized modules (OD-1), modules from two industries in one workspace, customer portal/chat, one complete workflow                                 | E2E passes; concurrent requests do not break invariants; domain permissions and data boundaries tested                                                                        |
| F4 Digital Workforce | deterministic workers, model gateway, tool registry, tier 1–5 profiles, memory, budgets, approvals                                                                                   | allowed actions work, disallowed are refused; real-model eval separate                                                                                                        |
| F5 Reliability       | durable tasks, lease/checkpoint, health/rehab/quarantine/reclaim, diagnostics                                                                                                        | failure injection, stale fencing and dedup tests pass                                                                                                                         |
| F6 Learning          | validated feedback, RAG, knowledge provenance, forecasting baseline, evaluation registry                                                                                             | measurable improvement or documented no-go without regression                                                                                                                 |
| F7 Expansion         | isolated engineering sandbox, gap detection, proposals, Git workflow, release gates                                                                                                  | new module candidate built through the SDK without production authority; licence/security/compatibility checks pass                                                           |
| F8 Scale             | capacity planner, fairness, quotas, zone simulation, DR                                                                                                                              | documented benchmark and restore drill; untested parts named                                                                                                                  |
| F9 Commercial        | billing, usage, marketplace, more verticals and modules by verified demand, integrations                                                                                             | entitlement/billing reconciliation and business E2E                                                                                                                           |
| F10 Hardening        | security review, accessibility, docs, runbooks, release readiness                                                                                                                    | all relevant gates verified; open risks and release decision                                                                                                                  |

**Current state:** F0 Discovery is done except PDF traceability matrix and the full-field risk register (BL-F0-01/02). The F1 _toolchain_ and _database role/RLS foundation_ items are done; the rest of F1 waits for the Master Construction Directive. R01 (cross-tenant leakage) and R02 (duplicated effects) tests are release-blocking at every gate.

## 9. Quality attributes

Security and isolation first, then correctness of effects, then cost (AI inference budget per tenant), then operability (OpenTelemetry traces, structured logs, SLOs once defined), then performance.

## 10. Universal module ecosystem (Amendment V2.1, ADR-0011)

**Principle:** one core, every industry, continuous evolution. The platform has no fixed number of modules, industries or templates. New capabilities arrive incrementally through documented extension interfaces, never by redesigning the core.

**Universal Module Engine** (`core/modules`, planned for F2):

- **Module manifest** (versioned schema): stable ID, semantic version, kind (horizontal / vertical / adapter), dependencies and compatibility ranges, capabilities provided and required, permission scopes, entitlements and quotas, configuration schema, event schemas, migrations, assistant tools, health checks, recovery procedures, localization, test suite reference, lifecycle status.
- **Registry and capability registry**: which modules exist, which versions, what each provides; dependency and compatibility resolution with explicit refusal of incompatible sets.
- **Lifecycle per workspace**: install, configure, upgrade, disable, migrate, recover. Diff and conflict check before activation; additive install; tenant customizations preserved (config overlays, three-way merge where needed, directive §10); disabling stops execution and keeps data available under retention and export; destructive migrations are a separate, approved operation; upgrades support rollback or forward recovery.
- **Trust boundary**: modules are first-party code from this repository, reviewed and tested like the core. No arbitrary third-party code with core or tenant privileges.

**Module SDK** (`packages/module-sdk`): the contracts a module implements (manifest, routes and API contracts, domain services, migrations, permissions, tools, events, health, recovery) and test helpers that every module must pass (tenant isolation, permission negatives, lifecycle). Shared services (identity, tenancy, policy, audit, events, billing, gateway) are consumed, never re-implemented.

**Composable workspaces**: a workspace holds any compatible set of modules and versioned templates from several industries. A template is a configuration bundle (modules, roles and grants, assistant profiles, workflows, resource types, regional formats (date, number, currency, time zone; the language is always English, ADR-0019), onboarding, default dashboard, invariants); it adds no core code. Per-workspace configuration, permissions, tools and assistant assignments; all module tables follow §4 (workspace-scoped, composite keys, forced RLS).

**Module intelligence**: a module may expose validated actions, domain knowledge and assistants through the shared gateway, tool registry and Policy Guard. No separate model or process per module; deterministic execution where it suffices.

**Expansion, learning, healing per module**: the Self-Expanding Engine (F7) detects unmet needs, researches reuse, and builds candidates through the SDK in a sandbox, passing licence, security, compatibility, quality and governance checks before a human-approved release. Self-learning is tenant-scoped, validated and reversible. Self-healing isolates, recovers and verifies health per module.

**Catalog truth**: `docs/product/module-catalog.md` (later the registry itself) records each entry's lifecycle status and evidence. Unimplemented modules are never shown as available.

**Acceptance (amendment §9), tracked as BL-MOD-\* in `docs/BACKLOG.md`**: new module and template through documented interfaces without core redesign; cross-industry coexistence in one workspace; domain-specific workflows, permissions and data boundaries tested; install/upgrade/disable/migrate/recover tested; data and customizations preserved; no cross-tenant access or privilege escalation; accurate catalog statuses.
