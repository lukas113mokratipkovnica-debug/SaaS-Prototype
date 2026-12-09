# Architecture (English summary of the specification)

Source of truth: `docs/specifications/` (Croatian). This file is a working summary so sessions do not re-read the PDFs. When they conflict, the specification wins (precedence in `docs/specifications/README.md`). Section references: **plan ch.N** = Master Plan v2, **§N** = Master Development Prompt v2, **A-N** = Open Source Integration addendum.

## 1. What the product is

A multi-tenant B2B2C business operating system. An organization (tenant) gets one or more isolated workspaces, an industry template, modular business services (60-module catalog in phases A/B/C), and a governed **digital workforce**: AI assistants that act only through the same business API as humans, under explicit permissions, budgets and approval gates.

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
modules/<module>/        business modules (catalog phases A/B/C)
intelligence/{gateway,router,tools,evals,rag}
database/{bootstrap,migrations}
infra/{compose,...}
```

**Exists today:** `packages/config`, `database/`, `infra/compose`, `scripts/`, `tests/`. Other directories are created only when they hold real code.

## 8. Phases (directive §27, verbatim names; exit gates translated)

| Phase                | Mandatory delivery (abridged)                                                                      | Exit gate                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| F0 Discovery         | PDF traceability, inventory, repo audit, baseline, research, ADRs, risk register                   | real scope and dependencies established                                |
| F1 Foundation        | repo/toolchain, core API, DB migrations, identity, tenancy, roles, audit, outbox                   | isolation and authorization pass negative tests                        |
| F2 Product Shell     | landing, auth UI, founder/tenant shell, provisioning, template/module registry, entitlements       | two isolated workspaces created automatically without duplication      |
| F3 First Value       | active phase-A modules, customer portal/chat, one complete workflow (order/booking or similar)     | E2E passes; concurrent requests do not break invariants                |
| F4 Digital Workforce | deterministic workers, model gateway, tool registry, tier 1–5 profiles, memory, budgets, approvals | allowed actions work, disallowed are refused; real-model eval separate |
| F5 Reliability       | durable tasks, lease/checkpoint, health/rehab/quarantine/reclaim, diagnostics                      | failure injection, stale fencing and dedup tests pass                  |
| F6 Learning          | validated feedback, RAG, knowledge provenance, forecasting baseline, evaluation registry           | measurable improvement or documented no-go without regression          |
| F7 Expansion         | isolated engineering sandbox, proposals, Git workflow, release gates                               | new module candidate built without production authority                |
| F8 Scale             | capacity planner, fairness, quotas, zone simulation, DR                                            | documented benchmark and restore drill; untested parts named           |
| F9 Commercial        | billing, usage, marketplace, more verticals, phase B/C modules, integrations                       | entitlement/billing reconciliation and business E2E                    |
| F10 Hardening        | security review, accessibility, docs, runbooks, release readiness                                  | all relevant gates verified; open risks and release decision           |

**Current state:** F0 Discovery is done except PDF traceability matrix and the full-field risk register (BL-F0-01/02). The F1 _toolchain_ and _database role/RLS foundation_ items are done; the rest of F1 waits for the Master Construction Directive. R01 (cross-tenant leakage) and R02 (duplicated effects) tests are release-blocking at every gate.

## 9. Quality attributes

Security and isolation first, then correctness of effects, then cost (AI inference budget per tenant), then operability (OpenTelemetry traces, structured logs, SLOs once defined), then performance.
