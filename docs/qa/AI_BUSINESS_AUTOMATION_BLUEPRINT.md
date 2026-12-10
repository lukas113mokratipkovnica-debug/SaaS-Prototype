# AI Business Automation Blueprint

Status (QA corner copy): **design document, ready for Founder review**. Nothing in this document is claimed as implemented unless its row says **BUILT** and names the code. Base: `origin/dev` at `7fb5889` (2026-12-10).

Source: the Founder's architecture brief of 2026-12-10 (five deliverables), read together with the Master Development Prompt v2 (§11–§15, §27), Master Plan v2, Architecture Amendment V2.1, English-Only Amendment V2.2 and Reuse-First Amendment V2.3. This document extends `docs/ARCHITECTURE.md`; it does not repeat it. Where the two differ, `docs/ARCHITECTURE.md` and the ADRs win until the Founder approves this blueprint.

## Status legend

| Mark        | Meaning                                                                           |
| ----------- | --------------------------------------------------------------------------------- |
| **BUILT**   | Code and tests exist on `dev`; the code path is named.                            |
| **PARTIAL** | Some of it exists; the missing part is named.                                     |
| **PLANNED** | Design only. No code. Phase and backlog target given.                             |
| **SIM**     | Can only be simulated in development (e.g. zones on one host). Never proof of HA. |

## Deviations from the brief (project rules win)

| Brief says                                 | Blueprint does                                                                                                                            | Rule                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| "50+ micro-services / packages"            | Open-ended catalog, no fixed count. Every module a genuine domain built on the Module SDK. Modules are in-process, not micro-services.    | Amendment V2.1, ADR-0011, ADR-0001    |
| "millions of concurrent micro-agents"      | Millions of **logical** agent slots and task records; physical processes are a small pool of workers. One process per agent is forbidden. | Prompt §14 (no pod per logical agent) |
| "~20:1 agents per active client"           | Configurable **logical slot** target per active workspace, not loaded models or processes. Real reserve comes from N-1 benchmarks.        | Prompt §14                            |
| "degraded = 70% capacity"                  | 0.7 is a **scheduling weight** and eligibility filter (low-risk work only), not 70% of intelligence.                                      | Prompt §15                            |
| "3 isolated zones (rooms)"                 | Zones are failure domains. In development they are labels on one host (**SIM**); production HA needs real independent domains.            | Prompt §14                            |
| "President / Prime Minister" governance    | Named **Experience Domain** (frontend) and **Execution Domain** (backend). The Founder keeps final authority over both.                   | English-only identifiers, ADR-0019    |
| Croatian UI terms (Kranist, Policija, ...) | English role names; the Croatian nickname appears once in the glossary for traceability only.                                             | English-Only Amendment V2.2           |
| "VA writes nothing directly"               | Kept and strengthened: models emit intents only; no tier is a security authority.                                                         | AGENTS.md rule 3                      |

## Glossary

| English name (used in code) | Brief's nickname           | One-line role                                                                 |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------------- |
| Placement Engine            | Kranist (crane operator)   | Bin-packs tasks into slots under hard constraints.                            |
| Policy Guard / Enforcer     | Policija (police)          | Denies, revokes leases, quarantines, records security incidents.              |
| Health & Rehab Controller   | Bolničari (medics)         | Moves workers between healthy, degraded and therapy; runs therapy steps.      |
| Resource Reclaimer          | Smetlari (cleaners)        | Sweeps dead workers, expired leases, orphaned sessions and slots.             |
| Logistics Supervisor        | Super-asistent logistike   | Watches placement quality, fairness, zone balance, congestion.                |
| Machine Load Supervisor     | Super-asistent opterećenja | Watches CPU/RAM/GPU, queues, latency, error rate, token and quota burn.       |
| SLA Supervisor              | Super-asistent SLA         | Watches heartbeats, deadlines, stuck tasks; triggers failover and escalation. |
| Forecaster                  | Prognostičari              | Predicts demand per industry, zone and hour; proposes capacity plans.         |
| Experience Domain           | Predsjednik (president)    | Ownership of UI surfaces, design system, client contracts.                    |
| Execution Domain            | Premijer (prime minister)  | Ownership of API, data, policy, execution, workers.                           |

---

## 0. The core idea: automate any business with one engine

A restaurant, a salon, a garage, a clinic, a law office and a warehouse look different, but their operations are built from the same small set of **business primitives**. The platform automates the primitives once, and industries become configuration plus genuine domain modules on top.

### 0.1 Business primitives (industry-agnostic)

| Primitive         | Examples across industries                              | Owning module (status)                                                       |
| ----------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Party             | guest, patient, client, vehicle owner, supplier         | `modules/customers` **BUILT**; suppliers **PLANNED**                         |
| Resource          | table, chair, lift, room, doctor, technician            | `modules/booking` (bookable resources) **BUILT**                             |
| Offering          | dish, haircut, oil change, consultation, product SKU    | `modules/catalog` **BUILT**                                                  |
| Commitment        | reservation, appointment, service slot                  | `modules/booking` **BUILT**                                                  |
| Order             | restaurant order, retail sale, repair order             | `modules/orders` **BUILT**                                                   |
| Stock             | ingredients, hair dye, spare parts, medical consumables | `modules/inventory` **BUILT**                                                |
| Bill of materials | recipe, service kit, repair parts list                  | **PLANNED** (`modules/bom`, F3+)                                             |
| Procurement       | purchase order, supplier reorder                        | **PLANNED** (`modules/procurement`)                                          |
| Work item         | kitchen ticket, job card, follow-up call                | `modules/tasks` **BUILT**                                                    |
| Staff & shift     | waiter, stylist, mechanic, nurse                        | `modules/staff` **BUILT**                                                    |
| Conversation      | WhatsApp, web chat, email, voice                        | `modules/webchat` **BUILT** (web only); other channels **PLANNED**           |
| Document          | incoming e-invoice, lab report, quote                   | **PLANNED** (`modules/documents`, OCR adapter)                               |
| Money movement    | fiscal receipt, payment, refund                         | **PLANNED** (`modules/fiscal`, `modules/payments`; region-specific adapters) |
| Device output     | kitchen/bar printer, label printer                      | **PLANNED** (`modules/print-routing` + local connector)                      |

### 0.2 Automation pattern (the same for every business)

Every automation in every industry is one of four shapes, all executed through the same pipeline (section 4.3):

1. **Event → deterministic reaction** (T1). Example: `order.completed` → deduct stock by BOM → if below threshold emit `stock.low`.
2. **Event → proposal → approval → action** (T3/T4). Example: `stock.low` → T3 drafts a purchase order → manager approves → order sent to supplier after commit.
3. **Conversation → intent → tool** (T2, escalation to T3). Example: guest asks for a table for four at 20:00 → `booking.create` tool → confirmation message.
4. **Schedule → analysis → recommendation** (T4/T5). Example: weekly margin analysis per recipe → recommendation card in the tenant panel; never an automatic price change.

### 0.3 Industry coverage strategy

Industries are added as **templates** (configuration bundles) composed from horizontal modules plus genuine vertical modules. The table is a seed, not a limit.

| Industry                                | Horizontal modules used                             | Vertical modules needed (all **PLANNED** unless noted)             | First automations                                              |
| --------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------- |
| Restaurant / bar                        | catalog, orders, inventory, booking, staff, webchat | bom (recipes), table-floor, kitchen-display, print-routing, fiscal | stock deduction per dish, auto PO drafts, waitlist, reminders  |
| Hair / beauty salon                     | booking, customers, staff, catalog, webchat         | service-kits, loyalty                                              | online booking, no-show reminders, product usage per service   |
| Auto repair                             | customers, booking, inventory, orders, tasks        | vehicles, repair-orders, parts-catalog, quotes                     | intake chat, quote drafts, parts reorder, ready-for-pickup SMS |
| Clinic / practice                       | booking, customers, staff, tasks                    | patient-records (regulated), consent, triage-forms                 | appointment booking, reminders; no clinical advice by AI       |
| Retail shop                             | catalog, orders, inventory, customers               | pos, returns, promotions                                           | reorder points, sales summaries, stock alerts                  |
| Hotel / rentals                         | booking, customers, staff, tasks                    | rooms, housekeeping, rates                                         | check-in messages, housekeeping task generation                |
| Professional services (law, accounting) | customers, tasks, booking                           | matters, time-tracking, documents, invoicing                       | intake, deadline tracking, document classification             |
| Trades / construction                   | customers, tasks, staff, inventory                  | jobs, site-logs, quotes, materials                                 | quote drafts, material lists, crew scheduling                  |
| Fitness / education                     | booking, customers, staff                           | memberships, classes, attendance                                   | class booking, membership renewals                             |
| Logistics / delivery                    | orders, staff, tasks                                | routes, dispatch, proof-of-delivery                                | dispatch suggestions, ETA messages                             |

Regulated domains (health, finance, legal) get stricter defaults: T2 never gives domain advice, approvals are mandatory for outbound messages that contain records, and retention follows `docs/plans/retention/DESIGN.md`.

---

## 1. System architecture and governance split

### 1.1 Logical architecture

```
                 ┌──────────────────────────── Experience Domain ────────────────────────────┐
                 │  apps/founder (Founder Panel)  apps/web (Tenant Panel)  apps/customer      │
                 │  channel adapters: web chat · WhatsApp · Viber · Instagram · email · voice │
                 └────────────────────────────────┬──────────────────────────────────────────┘
                                                  │ HTTPS (session) · SSE/WebSocket (events)
┌─────────────────────────────────────────────── Execution Domain ──────────────────────────────────────────────┐
│ apps/api (Fastify)                                                                                             │
│  identity → tenancy → authorization (RBAC) → module routes → core services                                    │
│                                                                                                                │
│  CORE (immutable pillars)                         │ MODULES (extensible, via Module SDK)                      │
│  identity · tenancy · authorization · audit        │ customers · catalog · inventory · orders · booking ·     │
│  events/outbox · durable-tasks · execution         │ staff · tasks · webchat · (planned: bom, procurement,    │
│  modules (engine) · provisioning · placement*      │ fiscal, documents, print-routing, ...)                   │
│                                                                                                                │
│  INTELLIGENCE: gateway (only path to models) · router · tools (registry + Policy Guard) · workforce runtime   │
│                                                                                                                │
│ apps/worker: outbox publisher · durable task executors · supervisors* · reclaimer · forecaster*              │
└──────────────────────────────────────────────┬─────────────────────────────────────────────────────────────────┘
                                               │
          PostgreSQL 16 (RLS forced)   ·   object storage*   ·   model servers (per zone)*   ·   bus*
                                                                   (* = PLANNED)
```

### 1.2 The eight load-bearing pillars, mapped to code

| #   | Pillar (brief)                                       | Status      | Where                                                                                             | Missing                                                                    |
| --- | ---------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | Identity, auth, self-provisioning                    | **PARTIAL** | `core/identity`, `apps/dev-idp`, `core/provisioning` (saga with steps and retry budget)           | Production OIDC provider, MFA enforcement, SSO federation per tenant       |
| 2   | Multi-tenant isolation                               | **BUILT**   | `database/migrations/20261209120000_foundation.sql`, `core/tenancy`, forced RLS                   | Per-workspace vector namespaces and cache prefixes once those stores exist |
| 3   | RBAC & permission engine                             | **BUILT**   | `core/authorization`, `app.roles`, `app.role_bindings`                                            | Hierarchical inheritance ladder (section 5.3) as seed data                 |
| 4   | Action whitelist, Policy Guard, AI guardrail gateway | **BUILT**   | `intelligence/tools/src/guard.ts`, `intelligence/gateway`, `intelligence/workforce/src/intent.ts` | Anomaly/loop detection feeding quarantine of agent instances               |
| 5   | Mass organization, bin-packing, 3-zone anti-affinity | **PLANNED** | —                                                                                                 | Whole Placement Engine (section 2), F8                                     |
| 6   | Shadow-watch, checkpoint, lease failover, lifecycle  | **PARTIAL** | `core/durable-tasks` (leases, fencing, checkpoints, health state machine, reclaimer)              | Standby assignment across zones, supervisor loop wiring in `apps/worker`   |
| 7   | Event-driven core and real-time bus                  | **PARTIAL** | `core/events`, `app.outbox_events`, `app.processed_events`, `app.audit_events`                    | SSE/WebSocket fan-out to panels                                            |
| 8   | Template & additive package engine                   | **BUILT**   | `core/modules` (registry, resolver, installations), `app.template_versions`                       | 1-click rollout manager with diff/snapshot/rollback UI (section 5.5)       |

### 1.3 Governance split

| Domain            | Owns                                                                                    | Cannot do                                               | Approval for its changes                                |
| ----------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| Founder           | `main`, releases, global policy, budgets, template and module publication               | —                                                       | Founder alone                                           |
| Experience Domain | `apps/web`, `apps/founder`, `apps/customer`, `packages/ui`, client-side contracts usage | Decide authorization; read data not returned by the API | Independent UI review; Founder for release              |
| Execution Domain  | `apps/api`, `apps/worker`, `core/*`, `intelligence/*`, `database/*`, `modules/*`        | Ship UI; publish templates without Founder approval     | Independent security review for security-critical paths |
| Engineering teams | Implement within an assigned domain and task (`CODE_TASKS.md`)                          | Approve their own security-critical code                | Reviewer other than the author                          |

The contract between the two domains is `packages/contracts` (zod schemas). Neither side changes it alone: a contract change needs a task that both domains acknowledge.

### 1.4 Zones in the architecture

Every stateless component (API, worker, model server) runs in each of zones A, B, C. PostgreSQL is a primary with synchronous standby in a second zone and an async replica in the third (**PLANNED**, F8). The API is zone-agnostic; workers declare their zone on registration (`app.worker_nodes.zone`, **BUILT**). Placement reads zone labels; it never infers them.

### 1.5 Event bus

- **Now (BUILT):** transactional outbox in PostgreSQL, at-least-once publisher, idempotent consumers via `app.processed_events`.
- **Real-time panels (PLANNED, F2/F3 UI):** the API exposes `GET /v1/events/stream` (SSE). The stream reads published outbox events filtered by the session's verified workspace and the caller's permissions. Payloads are minimal; the panel refetches details through normal routes, so authorization is applied twice.
- **External bus (PLANNED, only on measured need):** NATS JetStream with one subject prefix per workspace, consumers authenticated per service.

---

## 2. Mass organization, forecasting, 3-zone anti-affinity and failover

### 2.1 Capacity model (four layers, never mixed)

| Layer                 | What it counts                                              | Typical size per active workspace     | Stored in                         |
| --------------------- | ----------------------------------------------------------- | ------------------------------------- | --------------------------------- |
| Agent profiles        | Configured assistants (tier, autonomy, tools) per workspace | 3–20                                  | `app.agent_profiles` **BUILT**    |
| Logical slots         | Reserved right to run one task of one profile at once       | target 20 (configurable)              | `app.capacity_slots` **PLANNED**  |
| Physical workers      | OS processes that execute tasks                             | shared across thousands of workspaces | `app.worker_nodes` **BUILT**      |
| Inference concurrency | Parallel model calls a model server accepts                 | shared per zone and model class       | `app.model_endpoints` **PLANNED** |

A logical slot costs a few hundred bytes of database state until it is used. This is why "millions of agents" is cheap: they are rows, not processes.

### 2.2 Placement Engine (Kranist) — PLANNED (F8)

**Input:** a task to place = `{workspace_id, profile_id, tier, risk_class, deadline, priority, est_tokens, est_cpu_ms, criticality}`.

**Hard constraints** (never violated for utilization):

1. Worker state is `healthy`, or `degraded` and the task's risk class is `low`.
2. Worker zone has enough free inference concurrency for the tier's model class.
3. Workspace has an entitlement and quota for the work (`app.usage_counters`, **BUILT**).
4. Data residency and model policy of the workspace allow the zone and model.
5. For `critical` tasks: the standby is in a **different zone and a different node** from the primary.
6. Per-workspace concurrency cap (noisy-neighbour protection).

**Soft objective** (weighted score, lowest wins): `w1·cost + w2·fragmentation + w3·(1 - cache_locality) + w4·zone_imbalance + w5·latency_estimate`. Initial algorithm: **best-fit decreasing with weighted fair queuing** per workspace. OR-Tools CP-SAT is used offline for the nightly capacity plan only, when measurements show it beats best-fit (Reuse-First: Kueue/KEDA for physical resources once Kubernetes exists).

**Atomic reservation:** placement writes the slot reservation and the lease in one transaction with `SELECT ... FOR UPDATE SKIP LOCKED` on candidate slots. If no safe slot exists, the task stays queued, is degraded to a lower tier only if its profile allows, or is refused with an SLO reason. The decision and its inputs are stored in `app.placement_decisions` for audit.

### 2.3 Zone and anti-affinity rules

| Rule                   | Applies to                       | Enforcement                                                                   |
| ---------------------- | -------------------------------- | ----------------------------------------------------------------------------- |
| AA-1 primary/standby   | every `critical` task            | CHECK in `app.task_standbys`: `primary_zone <> standby_zone` and node differs |
| AA-2 supervisor spread | each supervisor role             | one instance per zone; a role never has all instances in one zone             |
| AA-3 replica spread    | API, worker pools, model servers | Kubernetes `topologySpreadConstraints` by zone (F8)                           |
| AA-4 no global ban     | workers of the same type         | the rule is per critical group, not "never two workers of a type in a zone"   |

**N-1 sizing:** with load spread evenly over three zones, losing one zone raises the others' load by 50% of their original load. Each zone therefore runs at most **~66% of its benchmarked sustainable throughput** in steady state. The real number comes from the F8 benchmark, not from slot counts.

### 2.4 Checkpoint and lease failover

Built on F5 (`core/durable-tasks`, **BUILT**): leases with fencing tokens, heartbeats that extend the lease and store progress, append-only checkpoints with SHA-256, fenced local steps, external steps with `unknown_outcome` and reconciliation.

Added for zones (**PLANNED**):

```
1. Primary (zone A) claims task T: lease L(token=n), standby S assigned in zone B (AA-1).
2. Primary heartbeats every h seconds; each heartbeat may write checkpoint C_k.
3. SLA Supervisor sees no heartbeat for lease_ttl (> 2h) → lease expires in SQL (database time).
4. Standby S claims T: new lease L(token=n+1). Any late write by the primary carries token n and is rejected.
5. S loads the latest checkpoint C_k, verifies its hash, resumes from step k+1.
6. External steps between C_k and failure that ended in unknown outcome are reconciled first, never blindly retried.
7. If zone B is also unhealthy, the task goes back to the queue with priority boost; it is never run twice in parallel.
```

Failback: when zone A returns, its workers start in probation (`in_therapy`), as already built; tasks are not moved back mid-flight.

### 2.5 Forecasting

- **Baseline first (PLANNED, F6/F8):** seasonal-naive per (industry, zone, hour-of-week) with prediction intervals; backtested before use. StatsForecast as the library; TimesFM/Chronos only if a backtest shows measurable gain.
- **Inputs:** arrival rate of tasks, service time per tier, tokens per task, industry calendars (lunch peaks for restaurants, Monday mornings for clinics).
- **Output:** a capacity plan row per zone and hour: `{expected_tasks_p50, p90, slots_needed, standby_needed, inference_concurrency_needed}`.
- **Action:** the plan is a proposal. Scale-up within the authorized budget is applied by the controller with hysteresis, cooldown and min/max; above budget it becomes a Founder approval card.

### 2.6 Health, therapy, police and cleaners — how they cooperate

Health state machine (**BUILT** in `core/durable-tasks/src/health.ts`): `healthy`, `degraded`, `in_therapy`, `quarantined`, `dead`. Score = 0.4·success + 0.2·latency + 0.2·(1 − resource pressure) + 0.2·(1 − validation failure rate), with minimum samples, hysteresis streaks and cooldown. Thresholds: degrade below 0.7, therapy below 0.4, recover at 0.85.

```
            score<0.7 (streak)            score<0.4
 healthy ───────────────────▶ degraded ─────────────▶ in_therapy
    ▲                            │  ▲                   │
    │ score≥0.85 (streak)        │  │ therapy passed    │ therapy failed or
    └────────────────────────────┘  └───────────────────┘ recoveries > budget
                                                          ▼
   any state ── security incident (Policy Guard) ──▶ quarantined ──(independent release)──▶ in_therapy
   any state ── missed sweeps / retirement ──────────▶ dead ──(Reclaimer)──▶ slots, leases, sessions freed
```

| Actor              | Trigger                                                   | Action                                                                                                                   | Cannot                                        |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Health & Rehab     | health score crosses threshold with streak                | degrade (weight 0.7, low-risk only), start therapy: drop context, reset state, reload policy, run a calibration task set | release from quarantine                       |
| Therapy cost check | therapy session ends                                      | if score not ≥ recover within `max_therapy_attempts` or cost > `therapy_budget`, retire to `dead`                        | keep retrying forever                         |
| Policy Guard       | denied tool call, scope violation, loop, anomaly          | deny, revoke lease, quarantine, write `app.security_events` and an incident                                              | auto-release; quarantine needs a second actor |
| Resource Reclaimer | dead worker, expired lease, orphaned session, unused slot | mark-and-sweep with owner and lease check; free slots                                                                    | delete audit, checkpoints needed for recovery |
| SLA Supervisor     | missed heartbeat, deadline risk, stuck task               | trigger failover (2.4), escalate to tenant or Founder                                                                    | change permissions                            |

Precedence: security incident > health score. Unknown health is never healthy (new workers start in therapy).

Health applies at two levels:

- **Worker node** (process): **BUILT**.
- **Agent instance** (a profile's runtime context in a slot, e.g. a long conversation with a "tired" context): **PLANNED**. Same state machine, signals from per-instance validation failures, latency and loop detection; therapy = context compaction or reset plus reload of the profile's policy version.

### 2.7 Supervisors as deterministic controllers

Supervisors are worker-side control loops, not LLM agents with authority. Each may call a T4 analyst model to **explain** a situation for the Founder Panel, but its actions are fixed functions with bounded effects.

| Supervisor   | Loop period | Reads                                          | Acts                                                     | Status                                              |
| ------------ | ----------- | ---------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------- |
| Logistics    | 10 s        | placement decisions, queue per zone, slot fill | rebalance queue weights, request capacity                | **PLANNED**                                         |
| Machine Load | 5 s         | node metrics (OpenTelemetry), quota burn       | mark nodes `degraded`, throttle tenants above fair share | **PLANNED**                                         |
| SLA          | 5 s         | lease expiry, deadlines, oldest task age       | failover, escalation, incidents                          | **PARTIAL** (sweep functions built, loop not wired) |

---

## 3. Database schema

Conventions (unchanged, `docs/ARCHITECTURE.md` §4): tenant tables have `workspace_id NOT NULL`, primary key `(workspace_id, id)`, composite foreign keys, RLS enabled and forced. **Platform tables** (fleet, zones, placement) have no `workspace_id` and are writable only by the worker role, readable by the Founder role.

### 3.1 Existing tables (BUILT)

| Group               | Tables                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity & tenancy  | `tenants`, `workspaces`, `users`, `user_identities`, `sessions`, `memberships`, `invitations`, `support_access_grants`                                                                                                                                                                                                                                                 |
| Authorization       | `permissions`, `roles`, `role_permissions`, `role_bindings`, `platform_role_bindings`                                                                                                                                                                                                                                                                                  |
| Audit & events      | `audit_events`, `security_events`, `outbox_events`, `processed_events`, `action_receipts`                                                                                                                                                                                                                                                                              |
| Catalog & templates | `registry_releases`, `taxonomy_nodes`, `modules`, `module_versions`, `module_dependencies`, `module_conflicts`, `module_capabilities`, `templates`, `template_versions`, `template_modules`, `template_industries`                                                                                                                                                     |
| Commercial          | `plans`, `plan_modules`, `plan_quotas`, `tenant_subscriptions`, `usage_counters`                                                                                                                                                                                                                                                                                       |
| Installations       | `module_installations`, `module_installation_events`, `provisioning_runs`, `provisioning_steps`                                                                                                                                                                                                                                                                        |
| Business modules    | `operations_settings`, `opening_hours`, `customer_profiles`, `customer_notes`, `notifications`, `stock_items`, `stock_movements`, `catalog_items`, `orders`, `order_items`, `order_counters`, `order_status_changes`, `bookable_resources`, `bookings`, `booking_notes`, `booking_reminders`, `employees`, `shifts`, `tasks`, `conversations`, `conversation_messages` |
| Workforce           | `agent_profiles` (tier 1–5, autonomy, allowed tools), `agent_profile_users`, `agent_tasks`, `agent_task_steps`, `agent_approvals`, `ai_usage_ledger`, `knowledge_documents`, `agent_feedback`                                                                                                                                                                          |
| Reliability         | `durable_tasks`, `durable_task_transitions`, `durable_task_steps`, `durable_task_checkpoints`, `worker_nodes` (zone, health state), `worker_health_transitions`, `incidents`                                                                                                                                                                                           |

### 3.2 New tables (PLANNED) — DDL sketch

These are design sketches for review, not migrations. Each becomes a dbmate migration in its phase, with RLS and grants written and reviewed then.

```sql
-- Platform: zones and capacity -------------------------------------------------------------
CREATE TABLE app.zones (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),      -- 'zone-a', 'zone-b', 'zone-c'
  failure_domain text NOT NULL,                                        -- real provider AZ or 'sim'
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','draining','down')),
  max_utilization numeric(3,2) NOT NULL DEFAULT 0.66 CHECK (max_utilization BETWEEN 0.1 AND 0.95),
  changed_at timestamptz NOT NULL DEFAULT now()
);
-- worker_nodes.zone gets a FK to zones(id) in the same migration.

CREATE TABLE app.model_endpoints (
  id text PRIMARY KEY,
  zone_id text NOT NULL REFERENCES app.zones(id),
  model_class text NOT NULL CHECK (model_class IN ('t1_nano','t2_chat','t3_balanced','t4_reasoning','t5_frontier')),
  max_concurrency integer NOT NULL CHECK (max_concurrency > 0),
  state text NOT NULL CHECK (state IN ('healthy','degraded','in_therapy','quarantined','dead'))
);

-- Tenant-scoped: logical slots and agent instances ------------------------------------------
CREATE TABLE app.capacity_slots (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  profile_id uuid NOT NULL,
  zone_id text NOT NULL REFERENCES app.zones(id),
  role text NOT NULL CHECK (role IN ('primary','standby','warm_reserve')),
  state text NOT NULL CHECK (state IN ('free','reserved','busy','draining')),
  reserved_by_task uuid NULL,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, profile_id) REFERENCES app.agent_profiles(workspace_id, id)
);

CREATE TABLE app.agent_instances (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  profile_id uuid NOT NULL,
  slot_id uuid NOT NULL,
  worker_id text NULL REFERENCES app.worker_nodes(id),
  policy_version text NOT NULL,
  state text NOT NULL DEFAULT 'in_therapy'
    CHECK (state IN ('healthy','degraded','in_therapy','quarantined','dead')),
  health_score numeric(4,3) NULL,
  context_tokens integer NOT NULL DEFAULT 0,
  quarantined_by text NULL,
  state_changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, slot_id) REFERENCES app.capacity_slots(workspace_id, id),
  CHECK ((state = 'quarantined') = (quarantined_by IS NOT NULL))
);

CREATE TABLE app.agent_instance_transitions (     -- append-only (reject_mutation trigger)
  workspace_id uuid NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  instance_id uuid NOT NULL,
  from_state text NOT NULL, to_state text NOT NULL,
  actor text NOT NULL, reason text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, instance_id) REFERENCES app.agent_instances(workspace_id, id)
);

-- Anti-affinity for critical tasks ---------------------------------------------------------
CREATE TABLE app.task_standbys (
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  primary_zone text NOT NULL REFERENCES app.zones(id),
  primary_worker text NOT NULL,
  standby_zone text NOT NULL REFERENCES app.zones(id),
  standby_worker text NOT NULL,
  PRIMARY KEY (workspace_id, task_id),
  CHECK (primary_zone <> standby_zone),            -- AA-1, enforced by the database
  CHECK (primary_worker <> standby_worker)
);

CREATE TABLE app.placement_decisions (             -- append-only, platform audit
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('placed','queued','downgraded','refused')),
  zone_id text NULL, worker_id text NULL,
  score numeric NULL,
  violated_soft jsonb NOT NULL DEFAULT '[]',
  reason text NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);

-- Lifecycle: therapy and reclaim -----------------------------------------------------------
CREATE TABLE app.therapy_sessions (
  id uuid PRIMARY KEY,
  subject_kind text NOT NULL CHECK (subject_kind IN ('worker','agent_instance')),
  subject_id text NOT NULL,
  steps jsonb NOT NULL,                           -- ['context_reset','policy_reload','calibration']
  score_before numeric(4,3), score_after numeric(4,3),
  cost_units integer NOT NULL DEFAULT 0,
  outcome text NULL CHECK (outcome IN ('recovered','retired','aborted')),
  started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz NULL
);

CREATE TABLE app.reclaim_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz NULL,
  leases_expired integer NOT NULL DEFAULT 0,
  slots_freed integer NOT NULL DEFAULT 0,
  sessions_closed integer NOT NULL DEFAULT 0,
  workers_retired integer NOT NULL DEFAULT 0
);

-- Forecasting ------------------------------------------------------------------------------
CREATE TABLE app.capacity_forecasts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  zone_id text NOT NULL REFERENCES app.zones(id),
  industry_key text NULL,
  bucket_start timestamptz NOT NULL,
  expected_p50 integer NOT NULL, expected_p90 integer NOT NULL,
  slots_needed integer NOT NULL, standby_needed integer NOT NULL,
  model_version text NOT NULL, backtest_mape numeric NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zone_id, industry_key, bucket_start, model_version)
);

-- Governance: rollout and sandbox ----------------------------------------------------------
CREATE TABLE app.rollouts (
  id uuid PRIMARY KEY,
  template_version_id uuid NOT NULL,
  strategy text NOT NULL CHECK (strategy IN ('canary','wave','all')),
  state text NOT NULL CHECK (state IN ('draft','approved','running','paused','completed','rolled_back')),
  approved_by uuid NULL,                           -- Founder user id; required before 'running'
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (state IN ('draft') OR approved_by IS NOT NULL)
);
CREATE TABLE app.rollout_targets (
  rollout_id uuid NOT NULL REFERENCES app.rollouts(id),
  workspace_id uuid NOT NULL,
  wave smallint NOT NULL,
  snapshot_ref text NULL,                          -- pre-upgrade config snapshot
  diff_digest text NULL,
  state text NOT NULL CHECK (state IN ('pending','applied','failed','rolled_back','skipped_conflict')),
  PRIMARY KEY (rollout_id, workspace_id)
);
CREATE TABLE app.sandbox_proposals (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('module','template','workflow','optimization')),
  origin text NOT NULL,                            -- gap detection, T5 run id, Founder request
  branch_ref text NULL,                            -- git branch in the sandbox repo
  checks jsonb NOT NULL DEFAULT '{}',              -- license, security, compatibility, tests, eval
  state text NOT NULL CHECK (state IN ('draft','checks_running','checks_failed','ready_for_review','approved','rejected','released')),
  reviewed_by uuid NULL, created_at timestamptz NOT NULL DEFAULT now()
);
```

Security incidents and audit logs need no new tables: `app.security_events` (tenant-scoped), `app.incidents` (platform, dedup) and `app.audit_events` (append-only) already exist. Quarantine of an agent instance writes all three in one transaction.

### 3.3 Business tables for the restaurant flow (PLANNED, F3+)

```sql
-- modules/bom: recipes as bills of materials (generic: also service kits and repair part lists)
CREATE TABLE app.bom_headers (workspace_id uuid NOT NULL, id uuid NOT NULL,
  catalog_item_id uuid NOT NULL, version integer NOT NULL, active boolean NOT NULL,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, catalog_item_id) REFERENCES app.catalog_items(workspace_id, id));
CREATE TABLE app.bom_lines (workspace_id uuid NOT NULL, bom_id uuid NOT NULL, line_no smallint NOT NULL,
  stock_item_id uuid NOT NULL, quantity numeric(14,4) NOT NULL CHECK (quantity > 0), unit text NOT NULL,
  PRIMARY KEY (workspace_id, bom_id, line_no),
  FOREIGN KEY (workspace_id, bom_id) REFERENCES app.bom_headers(workspace_id, id),
  FOREIGN KEY (workspace_id, stock_item_id) REFERENCES app.stock_items(workspace_id, id));
-- modules/procurement
CREATE TABLE app.suppliers (...);            -- workspace-scoped party
CREATE TABLE app.purchase_orders (...);      -- state: draft → approved → sent → received | cancelled
CREATE TABLE app.purchase_order_lines (...);
CREATE TABLE app.reorder_rules (...);        -- stock_item_id, min_qty, reorder_qty, supplier_id
```

---

## 4. Onboarding, auto-provisioning and the VA execution pipeline

### 4.1 Registration to first value

| Step | What happens                                                                                                                             | Status                                                          |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1    | Sign-up through OIDC (email + password + MFA, or Google/Microsoft SSO)                                                                   | **PARTIAL** (dev IdP only)                                      |
| 2    | Owner picks one or more industries; the catalog offers compatible templates and modules                                                  | **BUILT** (`GET /v1/catalog/offers`, taxonomy)                  |
| 3    | Owner picks a plan; subscription checked                                                                                                 | **BUILT** (`plans`, `tenant_subscriptions`)                     |
| 4    | Provisioning saga: tenant → workspace → membership (owner) → modules → configuration → assistant profiles → memory namespace → readiness | **BUILT** (`core/provisioning`, idempotent steps, retry budget) |
| 5    | Capacity: create logical slots for each profile, spread over zones (primary and standby per AA-1)                                        | **PLANNED** (F8)                                                |
| 6    | Warm-up: each new agent instance starts `in_therapy`, runs a calibration set, becomes `healthy`                                          | **PLANNED** (F5 extension)                                      |
| 7    | Onboarding checklist in the Tenant Panel: opening hours, menu or services, staff, channels                                               | **PARTIAL** (F2 shell)                                          |

Two sign-ups with the same idempotency key never create two workspaces (F2 exit gate, tested).

### 4.2 Default workforce per template (example: restaurant)

| Profile            | Tier | Autonomy            | Tools (examples)                                     | Approval needed for              |
| ------------------ | ---- | ------------------- | ---------------------------------------------------- | -------------------------------- |
| Kitchen runner     | 1    | bounded_autonomous  | `print.route_ticket`, `stock.deduct_by_bom`          | none (deterministic, low risk)   |
| Host chat          | 2    | approved_execution  | `booking.create`, `booking.cancel`, `faq.answer`     | bookings over party-size limit   |
| Floor coordinator  | 3    | draft               | `waitlist.reorder`, `po.draft`, `invoice.categorize` | every purchase order             |
| Purchasing analyst | 4    | read_only           | `analytics.margin_by_recipe`, `forecast.demand`      | n/a (recommendations only)       |
| Strategy (sandbox) | 5    | sandbox_engineering | sandbox tools only                                   | Founder approval for any release |

Tier 5 can never hold production write tools: the database already enforces `tier < 5 OR autonomy IN ('read_only','draft','sandbox_engineering')` (**BUILT**, F4 migration).

### 4.3 Execution pipeline (BUILT core, PLANNED placement step)

```
ingress (channel / UI / event / schedule)
 → verified identity (session or channel signature)
 → tenant resolver (server-side membership; never from headers or model output)
 → normalization + idempotency key
 → task record (durable_tasks / agent_tasks)
 → [PLANNED] placement: slot + zone + standby (section 2.2)
 → lease with fencing token
 → minimal context (workspace memory namespace, only needed records)
 → model via gateway (router picks model class by tier and budget)
 → structured intent (zod schema; has no workspace, tier, scope, lease or approval field)
 → Policy Guard: tool allow-list, permission, risk class, budget
 → approval gate (bound to action hash, expiring, single-use) when required
 → domain transaction: business write + action receipt + outbox event (+ fencing check)
 → checkpoint
 → after commit: external effects (print, message, supplier email) with retries and reconciliation
 → response + real-time event to panels
```

### 4.4 Worked example: a dine-in order with recipe stock deduction

1. Waiter enters order #142 (2 × Burger) in the Tenant Panel. `orders.create` runs in one transaction; `order.created` goes to the outbox. No AI involved.
2. T1 Kitchen runner consumes `order.created`: deterministic `print.route_ticket` creates a print job for the kitchen printer (after commit, through the local print connector).
3. Order is marked completed → `order.completed`. T1 runs `stock.deduct_by_bom`: for each line, read the active BOM version, write `stock_movements` (reason `sale`, reference order line) in one transaction with receipt key `order:142:line:1:deduct`. A replay of the event finds the receipt and does nothing.
4. Bun stock falls under its reorder rule → `stock.low` event.
5. T3 Floor coordinator drafts a purchase order: supplier, quantity from the reorder rule adjusted by the T4 forecast. The intent is validated; the Policy Guard sees risk class `money` and creates an approval.
6. Manager approves in the panel (approval bound to the PO hash). `po.send` commits the state change and outbox row; the worker sends the email to the supplier after commit, with retry and an `unknown_outcome` path.
7. Every step writes `audit_events`; the Founder Panel sees only aggregates, never the order content.

The same flow serves a salon (service kit deducts dye), a garage (repair order deducts parts) and a shop (sale deducts SKU): only the BOM content differs.

### 4.5 Escalation between tiers

T2 escalates to T3 when the intent is outside its tool list or confidence is below the profile's threshold; T3 escalates to a human role (shift lead → manager → owner) for approvals; T4 and T5 never act, they recommend. Escalation is a new task with `causation_id` set, so the chain is traceable.

---

## 5. Founder Panel, governance and the self-diagnostic sandbox

### 5.1 Founder Panel views (`apps/founder`, PLANNED F2–F8)

| View                 | Shows                                                                                                         | Data source                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Fleet overview       | Workers and agent instances by state and zone; slot ratio per active workspace vs target                      | `worker_nodes`, `agent_instances`, `capacity_slots` |
| Zones                | Per zone: state, utilization vs N-1 limit, queue depth, oldest task age, anti-affinity violations (must be 0) | zones, metrics                                      |
| Failover log         | Lease takeovers, cross-zone, with time to resume                                                              | `durable_task_transitions`, `task_standbys`         |
| Health & therapy     | Degraded and in-therapy counts, therapy success rate and cost, retirements                                    | `therapy_sessions`, transitions                     |
| Security             | Quarantines, denied actions by type, open incidents; release requires a second actor                          | `security_events`, `incidents`                      |
| Reclaimer            | Freed slots, expired leases, closed sessions per run                                                          | `reclaim_runs`                                      |
| Cost & profitability | Token and compute cost per tier and per plan; revenue per plan; margin                                        | `ai_usage_ledger`, subscriptions                    |
| Catalog              | Every module and template with true lifecycle status                                                          | registry tables, `module-catalog.md`                |
| Rollout manager      | Template version diff, affected workspaces, waves, pause and rollback                                         | `rollouts`, `rollout_targets`                       |
| Sandbox approvals    | Proposals with check results; approve or reject                                                               | `sandbox_proposals`                                 |

The Founder Panel never shows tenant business content by default. Viewing a workspace requires a time-limited, audited support grant (`support_access_grants`, **BUILT**).

### 5.2 Cost controls

- Per-workspace monthly AI budget from the plan; the gateway refuses calls above it (**BUILT** budget check in the gateway; plan link **PARTIAL**).
- Router picks the cheapest model class that the tier allows; T1 uses no model where a rule suffices.
- Alerts at 80% and 100% of budget; above-budget capacity proposals go to the Founder.

### 5.3 Tenant RBAC ladder

Seed roles per workspace: `operator` ⊂ `shift_lead` ⊂ `manager` ⊂ `owner`. Inheritance is materialized as role-permission rows at seed time, so the check stays a plain lookup on the server. Assistants get their own permission sets, never a human role, and can never grant permissions.

### 5.4 Self-diagnostic sandbox (F7)

- Separate environment: own database with synthetic data, own git repository fork, no production credentials, no network except the allow-listed package registry and model gateway.
- T5 inputs: gap reports (unmet intents, frequent escalations), Founder requests, incident clusters.
- T5 outputs: a branch plus a `sandbox_proposals` row. Checks: license (SPDX allow-list), security scan, module SDK conformance tests, tenant-isolation tests, eval suite, performance budget.
- Release path: checks pass → independent review → Founder approval → merge to `dev` by a human-reviewed PR → normal release. The sandbox has no route to `main` or production.

### 5.5 One-click template upgrades

Click = create a rollout. For each target workspace: compute diff (added modules, config overlay changes), detect conflicts with owner customizations (three-way merge), snapshot, apply additively, run readiness checks, record. Waves: canary 1% → 10% → all, auto-pause on error rate above threshold. Rollback restores the snapshot of configuration; data written since is kept (additive rule).

---

## 6. QA and verification plan

Every component gets positive and negative tests before its status moves from PLANNED. Release-blocking at every gate: R01 cross-tenant leakage, R02 duplicated effects.

| Component        | Tests that prove it                                                                                                     | Gate type                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Placement Engine | Property tests: no output ever violates a hard constraint (random fleets, 10⁵ cases); fairness test with a noisy tenant | unit (fast-check)                            |
| Anti-affinity    | DB CHECK rejects same-zone standby; placement refuses when only one zone is up for a critical task                      | integration                                  |
| Lease failover   | Kill primary mid-task; standby resumes from checkpoint; stale write with old fencing token rejected                     | integration (fault proxy, **BUILT** harness) |
| Zone outage      | Mark zone `down`; all its tasks resume elsewhere within SLO; N-1 utilization within limit                               | SIM locally, real in F8                      |
| Health & therapy | Hysteresis (no flapping), therapy budget retires, unknown health never placed                                           | integration (**BUILT** for nodes)            |
| Policy Guard     | Disallowed tool, foreign workspace id in intent, loop → deny + quarantine + incident                                    | unit + integration                           |
| Reclaimer        | Never deletes a live lease or a checkpoint needed for recovery                                                          | integration                                  |
| BOM deduction    | Event replay deducts once; concurrent orders keep stock consistent                                                      | integration (concurrency)                    |
| Provisioning     | Duplicate sign-up → one workspace; failed step resumes                                                                  | integration (**BUILT**)                      |
| Rollout          | Customization preserved; rollback restores config; conflict skips the workspace                                         | integration                                  |
| Forecasting      | Backtest MAPE recorded vs seasonal-naive; no deploy if worse                                                            | offline eval                                 |
| End to end       | Restaurant order → print job → stock deduction → PO draft → approval → send                                             | Playwright + API                             |

Commands stay as defined: `pnpm run verify`, `pnpm run test:integration`, `pnpm run check:language`. Results go to `docs/TEST_REPORT.md` with exit codes. Nothing in this section has been run for the PLANNED components.

---

## 7. Delivery roadmap

| Order | Work                                                                 | Phase | Depends on            |
| ----- | -------------------------------------------------------------------- | ----- | --------------------- |
| 1     | Wire F5 supervisor loop and incident route (open F5 items)           | F5    | review of F5          |
| 2     | SSE event stream for panels                                          | F2/F3 | outbox (built)        |
| 3     | `modules/bom` + `modules/procurement` with BOM deduction and PO flow | F3    | inventory, orders     |
| 4     | Agent instance health (same state machine as nodes)                  | F5    | 1                     |
| 5     | Zones table, model endpoints, `task_standbys` with AA-1              | F8    | 1                     |
| 6     | Placement Engine (best-fit + fair queuing), placement decisions log  | F8    | 5                     |
| 7     | Forecasting baseline + capacity plan proposals                       | F6/F8 | 6, usage history      |
| 8     | Founder Panel views (fleet, zones, security, cost)                   | F2–F8 | 5, 6                  |
| 9     | Rollout manager                                                      | F2/F9 | module engine (built) |
| 10    | Sandbox proposals pipeline                                           | F7    | review process        |
| 11    | Channel adapters: WhatsApp, email, voice; fiscal and print adapters  | F9    | per-region research   |

## 8. Risks and open questions for the Founder

1. **Fiscalization and e-invoices are country-specific.** Which country first? The adapter design depends on it.
2. **"20:1" target**: confirm it is logical slots per active workspace (this blueprint's reading).
3. **Model hosting**: self-hosted open-weight models per zone, or a hosted API first? This changes zone cost and data residency.
4. **Regulated industries** (clinics): do they enter the first commercial wave? They need extra compliance work.
5. **The word "qa" in the brief** was read as a QA/verification section (section 6). Please confirm or correct.

---

## Appendix A. Policy Guard decision table

Evaluated in this order; the first matching row decides. All inputs come from server state; nothing comes from the model.

| #   | Check                                                                   | On failure                                        | Writes                                       |
| --- | ----------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------- |
| 1   | Intent parses against the tool's zod schema                             | deny `invalid_intent`; count a validation failure | `agent_task_steps`                           |
| 2   | Tool is in the profile's `allowed_tools`                                | deny `tool_not_allowed`; **security signal**      | `security_events`                            |
| 3   | Workspace module that owns the tool is installed and enabled            | deny `module_disabled`                            | `agent_task_steps`                           |
| 4   | Profile holds the tool's permission in this workspace                   | deny `permission_denied`; **security signal**     | `security_events`                            |
| 5   | Every referenced record exists in the session workspace (RLS + lookup)  | deny `not_found` (never reveal other workspaces)  | `security_events` if the id exists elsewhere |
| 6   | Lease is held and fencing token is current                              | deny `stale_lease`                                | `durable_task_transitions`                   |
| 7   | Budget (tokens, tool calls, steps) not exceeded                         | deny `budget_exhausted`; task ends `failed`       | `ai_usage_ledger`                            |
| 8   | Instance state allows the risk class (degraded → low only)              | deny `health_restricted`; task re-queued          | `placement_decisions`                        |
| 9   | Loop detector: same tool + same arguments hash ≥ 3 times in one task    | deny `loop_detected`; **security signal**         | `security_events`                            |
| 10  | Risk class requires approval and no valid approval for this action hash | pause `approval_required`                         | `agent_approvals`                            |
| 11  | All passed                                                              | execute in one transaction                        | receipt, audit, outbox                       |

**Quarantine rule (PLANNED):** 3 security signals for one agent instance inside 10 minutes, or 1 signal of severity `critical`, quarantine the instance and revoke its lease. Release needs a human with the `platform.security.release` permission who is not the actor that triggered it.

## Appendix B. Tunable parameters (defaults, all configurable per environment)

| Parameter                        | Default                     | Used by               | Status                                       |
| -------------------------------- | --------------------------- | --------------------- | -------------------------------------------- |
| `health.degradeBelow`            | 0.70                        | Health & Rehab        | **BUILT**                                    |
| `health.therapyBelow`            | 0.40                        | Health & Rehab        | **BUILT**                                    |
| `health.recoverAt`               | 0.85                        | Health & Rehab        | **BUILT**                                    |
| `health.minSamples`              | per code                    | Health & Rehab        | **BUILT**                                    |
| `therapy.maxAttempts`            | 2                           | Therapy cost check    | **PLANNED**                                  |
| `therapy.budgetUnits`            | 1 calibration set + 1 reset | Therapy cost check    | **PLANNED**                                  |
| `lease.ttlSeconds`               | 30                          | durable tasks, SLA    | **PARTIAL** (configurable today)             |
| `lease.heartbeatSeconds`         | 10 (ttl / 3)                | workers               | **PARTIAL**                                  |
| `slots.targetPerActiveWorkspace` | 20                          | Placement, Forecaster | **PLANNED**                                  |
| `zone.maxUtilization`            | 0.66 (N-1)                  | Placement             | **PLANNED**                                  |
| `degraded.weight`                | 0.7                         | Placement             | **PLANNED**                                  |
| `workspace.maxConcurrentTasks`   | from plan quota             | Placement             | **PLANNED**                                  |
| `police.signalsToQuarantine`     | 3 in 10 min                 | Policy Guard          | **PLANNED**                                  |
| `reclaimer.periodSeconds`        | 60                          | Reclaimer             | **PARTIAL** (function built, loop not wired) |
| `forecast.horizonHours`          | 168                         | Forecaster            | **PLANNED**                                  |
| `scale.cooldownMinutes`          | 15                          | capacity controller   | **PLANNED**                                  |

## Appendix C. Failure modes and responses

| Failure                       | Detected by                 | Automatic response                                               | Human step                               |
| ----------------------------- | --------------------------- | ---------------------------------------------------------------- | ---------------------------------------- |
| Worker process crash          | missed heartbeat (SLA)      | lease expires; standby or another worker resumes from checkpoint | none                                     |
| Worker slow but alive         | health score (Machine Load) | degrade → low-risk work only; therapy if worse                   | none                                     |
| Model endpoint errors         | gateway error rate          | router falls back to another endpoint of the same class          | Founder if all endpoints of a class fail |
| Whole zone lost               | zone health (Logistics)     | zone `down`; tasks resume in other zones; queue if N-1 exceeded  | Founder approves extra capacity          |
| Database primary lost         | DB health                   | promote synchronous standby (F8 runbook)                         | on-call confirms                         |
| Agent loops or misuses tools  | Policy Guard                | deny, quarantine, incident                                       | security release                         |
| External call outcome unknown | effects layer               | `unknown_outcome`, reconcile before retry                        | manual reconcile if no API to check      |
| Outbox backlog grows          | queue age metric            | scale publisher; backpressure on new tasks                       | Founder if above budget                  |
| Tenant floods the system      | fair queues                 | per-workspace cap; others unaffected                             | none                                     |
| Forecast wrong                | backtest error              | fall back to seasonal-naive plan                                 | review model                             |

## Appendix D. Service levels (proposed, to be measured in F8 before they become promises)

| Flow                                       | Target                 |
| ------------------------------------------ | ---------------------- |
| T1 deterministic reaction (event → effect) | p95 < 1 s after commit |
| T2 chat reply                              | p95 < 4 s              |
| T3 draft (PO, categorization)              | p95 < 30 s             |
| Failover resume after worker loss          | < 2 × lease TTL        |
| Zone loss: critical tasks resumed          | < 2 minutes            |
| Provisioning: sign-up to usable workspace  | p95 < 60 s             |
| Anti-affinity violations                   | 0 (hard constraint)    |
| Cross-tenant reads                         | 0 (release-blocking)   |

## Appendix E. API and event contracts (PLANNED additions)

| Contract                                                      | Kind   | Caller                     | Authorization                                                 |
| ------------------------------------------------------------- | ------ | -------------------------- | ------------------------------------------------------------- |
| `GET /v1/events/stream`                                       | SSE    | Tenant Panel               | session + workspace membership; events filtered by permission |
| `GET /v1/founder/fleet`                                       | HTTP   | Founder Panel              | platform role `founder`                                       |
| `GET /v1/founder/zones`                                       | HTTP   | Founder Panel              | platform role `founder`                                       |
| `POST /v1/founder/zones/{id}/drain`                           | HTTP   | Founder Panel              | `founder` + action receipt + audit                            |
| `POST /v1/founder/quarantine/{id}/release`                    | HTTP   | Founder Panel              | `platform.security.release`, not the triggering actor         |
| `POST /v1/founder/rollouts`                                   | HTTP   | Founder Panel              | `founder`; starts as `draft`                                  |
| `POST /v1/founder/rollouts/{id}/approve`                      | HTTP   | Founder Panel              | `founder`, single-use approval                                |
| `POST /v1/workspaces/{id}/boms`                               | HTTP   | Tenant Panel               | `inventory.manage`                                            |
| `POST /v1/workspaces/{id}/purchase-orders/{po}/approve`       | HTTP   | Tenant Panel               | `procurement.approve` (manager+)                              |
| `order.completed`, `stock.low`, `po.approved`, `po.sent`      | events | modules, T1/T3             | workspace-scoped consumers                                    |
| `agent.quarantined`, `zone.state_changed`, `lease.taken_over` | events | supervisors, Founder Panel | platform consumers only                                       |

Every event uses the envelope in `docs/ARCHITECTURE.md` §5. Every write route carries an idempotency key.
