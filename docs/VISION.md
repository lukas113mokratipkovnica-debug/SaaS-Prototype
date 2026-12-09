# SaaS Prototype: Our Vision

Status: vision statement, written 2026-12-09 at the Founder's request. It describes where the platform is going. It is not a status report: what exists today is recorded in `docs/PROJECT_STATUS.md`, and nothing in this document is a claim that a feature is working. Items not yet built are marked **(planned)**.

Sources: the Master Plan v2, the Master Construction & Full-Stack Development Directive v2, the Open Source Integration addendum v2, Architecture Amendment V2.1 (universal module ecosystem), English-Only Amendment V2.2, Assembly-First Amendment V2.3, the Git identity and governance update, the Project Synchronization Protocol, the Founder Command & Task Management Protocol, and the permanent project instructions. Technical detail lives in `docs/ARCHITECTURE.md`; decisions live in `docs/DECISIONS.md`.

---

## 1. Mission

**Give every business, in every industry, a secure operating system that runs its daily work: an isolated digital workspace where people and governed digital assistants carry out real business actions together.**

Most small and mid-sized businesses run on a patchwork of disconnected tools, spreadsheets and manual effort. Large enterprises can afford integrated systems and engineering teams; most businesses cannot. SaaS Prototype aims to close that gap with one platform that:

- adapts to any business, profession or organizational structure instead of forcing one industry's model on everyone;
- delivers reliable business actions (bookings, orders, invoices, schedules, inventory, case files), not only conversations;
- puts a capable digital workforce inside each business, under the owner's control, with clear permissions, budgets and approvals;
- keeps every tenant's data strictly isolated and every effect traceable;
- improves over time through learning, healing and expansion that is validated, reversible and governed.

Motto: **One core. Every industry. Continuous evolution.**

## 2. The Business Operating System idea

A conventional SaaS product solves one problem for one kind of customer. A Business Operating System is a stable core that every business capability plugs into, the way applications plug into a computer's operating system.

The core provides what every business needs and what must never be re-implemented per feature:

| Core service                       | What it guarantees                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| Identity and authentication        | every actor, human or digital, has a verified identity                                          |
| Tenancy and workspaces             | every row of business data belongs to exactly one workspace                                     |
| Authorization and policy           | deny by default; permissions are explicit, scoped and auditable                                 |
| Execution and idempotency          | a business action happens once, even when requests are retried                                  |
| Audit and security events          | append-only record of who did what, when and why                                                |
| Events and outbox                  | reliable, at-least-once delivery of business events to consumers                                |
| Module engine                      | business capabilities are installed, configured, upgraded and removed without changing the core |
| AI gateway                         | the only path to any model, with routing, budgets, validation and audit                         |
| Billing and entitlements (planned) | what a tenant pays for is exactly what it can use                                               |

Business capabilities (modules) sit on top of this core. A workspace becomes "a dental clinic", "a restaurant", "a logistics company" or a combination of several through the modules and templates it activates, not through custom code in the core.

### The basic life cycle

Registration → identity confirmation → organization → workspace → industry choice → plan and entitlements → automatic provisioning → configuration → first business value → value tracking → upgrade → export or shutdown.

A business owner should be able to go through this path without a sales call or an engineer, and should be able to leave with their data at any time.

## 3. Multi-tenant B2B2C: three planes, isolated workspaces

The platform serves three audiences, each with its own surface. All three use the same business API; none of them gets a back door.

| Plane                         | Who                                                                             | Purpose                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Platform Control Plane**    | the Founder and authorized operators                                            | organizations, plans, catalog, versions, incidents, infrastructure, costs, model and release approvals. A platform administrator does **not** automatically see tenant content. |
| **Tenant Business Plane**     | owners, managers, shift leads, employees, private and shared digital assistants | run the business: modules, workforce, permissions, approvals, communication, configuration, consumption, data export                                                            |
| **Customer Experience Plane** | the tenant's own customers                                                      | public business profile, web chat, orders, bookings, status, support. Customers see only public data and their own data, with abuse protection.                                 |

That is the B2B2C shape: we serve businesses (B2B), and through them their customers (B2C).

### Tenants and workspaces

- A **tenant** (organization) is the billing and legal boundary.
- A **workspace** is the operational boundary. A tenant may own several workspaces.
- Every business record carries its workspace, and the database itself refuses cross-workspace access: workspace-scoped keys, composite foreign keys and row-level security that is enabled and forced. The application's runtime role cannot bypass it.
- The workspace context comes only from the verified session and a server-side membership check, never from request headers, request bodies or model output.

Cross-tenant data leakage and duplicated business effects are treated as release-blocking risks at every phase gate.

## 4. Digital assistants: a governed digital workforce

Each workspace has digital assistants that work alongside people. They are colleagues with job descriptions, not chatbots with root access.

Principles:

1. **Models propose; server code decides and executes.** An assistant produces a structured intent. Deterministic server code validates it, checks permissions, applies risk and approval rules, and only then executes.
2. **Assistants use the same business API as humans.** A tool is a typed business operation with a schema, a required permission, a risk class and an approval policy. There are no generic SQL, shell or URL-fetching tools.
3. **Model output never carries authority.** Tenant, role, approval and lease come only from server state.
4. **Approval gates** apply to money, external messages, deletion and permission changes. Approvals are bound to the exact action, expire and can be used once.
5. **No self-escalation.** An assistant cannot grant itself or another assistant a permission, and cannot bypass the Policy Guard.
6. **Budgets.** Every assistant and workspace has execution and inference budgets; exceeding them stops work instead of silently increasing cost.
7. **Assistants answer in English**, including when the user writes in another language (see section 10).

### The execution pipeline

Ingress → verified identity → tenant resolution → normalization → idempotency check → task → routing → lease → minimal context → structured intent → schema validation → tool authorization → risk and approval → transaction with fencing → receipt, audit and outbox event → checkpoint → response.

Every step exists so that a wrong, manipulated or duplicated model output cannot become a wrong business effect.

## 5. Five tiers of digital intelligence

Intelligence is graded by the kind of work, so that each task uses the cheapest capability that does it well.

| Tier                         | Work                                        | Typical engine                                  |
| ---------------------------- | ------------------------------------------- | ----------------------------------------------- |
| **T1 Micro-operations**      | lookups, formatting, validation, routing    | deterministic code; a model only when necessary |
| **T2 Communication**         | FAQ, customer conversation, simple requests | small language model                            |
| **T3 Operations**            | workflow and document coordination          | mid-size model with tools                       |
| **T4 Analytics**             | optimization, planning, forecasting         | larger model plus statistical methods           |
| **T5 Research and strategy** | strategy, research, new-module candidates   | strongest model, inside a sandbox only          |

**Tier, autonomy level and permission set are three independent axes.** A tier describes capability, never authority. A T5 assistant does not get more permissions than a T1 assistant; it gets exactly the permissions the workspace owner granted it.

## 6. Model-agnostic, open-weight AI and the Model Factory

### Model-agnostic by design

- One **AI gateway** is the only path to any model. It handles routing by tier, budgets, structured output validation, redaction and audit.
- Providers sit behind an adapter, so models are interchangeable. The model registry is deliberately replaceable: no model is assumed to be the best or the newest.
- Preference for **open-weight models** that can run on our own infrastructure, for cost control, data residency and independence.
- **Resource efficiency**: deterministic code first, the smallest model that meets the quality bar second, larger models only where measured value justifies them. No separate model or process per module or per assistant.

### The Model Factory (planned)

A controlled pipeline to develop our own branded, versioned business model or set of adapters on top of open-weight base models. We never claim the original base weights as ours.

| Stage       | Content                                                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M0**      | model registry, immutable revisions, license hash, tokenizer and chat template, runtime matrix, inference-only baseline                                                                               |
| **M1**      | 300 to 1,000 reviewed synthetic or approved business scenarios as an evaluation set: tool schema, refusal, tenant boundary, documents, numeric checks; split by workspace and time to prevent leakage |
| **M2**      | retrieval and validated feedback before any training; measure exact tool selection, argument validity, end-to-end business outcome, latency, token cost, hallucination and safety                     |
| **M3**      | supervised fine-tuning and adapters only on approved, legally usable data, with dataset provenance, privacy review and memorization assessment                                                        |
| **Release** | evaluation gate, signed artifacts, model cards, canary, rollback                                                                                                                                      |

Proposed evaluation gates (targets to agree on, not results): 100% pass on isolation and forbidden-action tests, zero duplicated business effects under failure injection, at least 99% valid tool calls on the selected test set, no regression in business-task success, cost and latency within a preset budget. For actions involving money, rights, employees and sensitive data, deterministic validation and human approval stay independent of any model.

Tenant-specific adapters are kept separate from shared models. Training on several tenants' private data together is not the default and requires an explicit, authorized legal process. No pretraining from scratch before business value and a separate budget are proven.

## 7. A universal, extensible module ecosystem

Architecture Amendment V2.1 is the controlling requirement here.

### No fixed module count

The platform has **no fixed number of modules, industries or templates**. The 60 modules in the original directive are illustrative starting examples, not a target and not a limit. The catalog grows incrementally according to verified demand, technical feasibility, security and regulation. A module is never presented as available before it is implemented and tested; the catalog's truth lives in `docs/product/module-catalog.md` and, later, in the registry itself.

### Every module is a genuine domain

A module is not a renamed generic form. Where applicable, each module has its own identity and version, business logic, data model, workflows, user interface, API contracts, permission scopes, assistant configuration and tools, domain knowledge, analytics, integrations, configuration, security and compliance requirements, health checks, recovery procedures, automated tests and independent lifecycle.

### Universal Module Engine and Module SDK

- **Module manifest**: a versioned description of what a module is, what it needs and what it provides.
- **Registry**: which modules and versions exist; dependency and compatibility resolution that refuses incompatible sets explicitly.
- **Lifecycle per workspace**: install, configure, upgrade, disable, migrate, recover. Installs are additive; tenant data and customizations are preserved; disabling stops execution but keeps data available for retention and export; destructive migrations are a separate, approved operation.
- **Module SDK**: the contracts every module implements and the test helpers every module must pass, including tenant isolation, permission negatives and lifecycle tests. Shared core services are consumed, never re-implemented.
- **Trust boundary**: modules are first-party, reviewed code. No arbitrary third-party code runs with core or tenant privileges.

### Composable, cross-industry workspaces

A business is rarely just one industry. A hotel runs a restaurant; a clinic sells products; a workshop takes bookings and manages inventory. A workspace can therefore combine compatible modules and templates from several industries. A **template** is a configuration bundle (modules, roles, assistant profiles, workflows, regional formats, onboarding, dashboard), not core code. A template's "locale" means date, number and currency formats and the time zone; the language is always English.

## 8. Self-learning, self-healing and self-expanding engines

These three engines make the platform improve over time. Each is an independently testable component with hard safety limits. "Autonomous" never means "unsupervised in production".

### Self-learning (planned)

- Distinguishes memory, knowledge retrieval, rule optimization, forecasting and real model-weight changes. Retrieval is never presented as training. No uncontrolled fine-tuning after every conversation.
- Memory layers: working, episodic, semantic, procedural and collective. Every record carries workspace, provenance, access control, verification status, retention and version. Unverified or conflicting memory never becomes a business rule automatically.
- Learning loop: observe → privacy filter → normalize → verify → extract patterns → propose → offline evaluation → risk gate → approve or bounded auto-apply → canary → measure → promote or roll back.
- Success is measured in business outcomes (errors avoided, time saved, cost, waste, satisfaction), not in the number of AI actions.
- Learning is tenant-scoped, validated, versioned and reversible. Changes to permissions, billing, medical, employment or legal rules and to production model weights always need independent control. The Founder sees learning proposals with sources, expected effect, evaluation results and risk, and can reject them; business owners can review, correct and switch learning off.

### Self-healing (planned)

- Supervisory roles run as deterministic controllers: logistics, machine load, SLA, forecasting, policy enforcement ("police"), health and rehabilitation ("medics") and resource reclamation ("cleaners").
- Health state machine for workers and assistants: healthy, degraded, in therapy, quarantined, dead, with defined transitions, reasons and timestamps.
- Recovery path: detect → classify → contain → repair, restart or fail over → validate → reintegrate or retire. Bounded retries, circuit breakers, backoff, recovery budgets and restart-storm protection.
- Quarantine revokes credentials and leases, blocks tool calls, preserves evidence and requires an independent check before return.
- Durable tasks with leases and fencing tokens, so a stale worker can never overwrite newer work; checkpoints so work resumes instead of repeating.
- Pre-authorized runbook actions (restart, rollback to a signed version, queue limiting, approved fallback) may run automatically. Core security code is never changed autonomously in production; AI may propose and test a patch only in a sandbox.

### Self-expanding (planned)

- A separate engineering laboratory that detects missing capabilities, analyzes requirements, researches reuse, proposes modules, writes code and tests, and prepares a pull request, building new modules through the same Module SDK.
- Pipeline: demand signal → deduplication → problem statement → build-vs-reuse → risk, feasibility and cost → acceptance criteria → design and manifest → isolated Git branch → sandbox implementation → full test suite → diff review → signed artifact → **human approval** → staging → canary → promote or roll back.
- Sandbox limits: own workload identity, ephemeral filesystem, synthetic or approved test data, no production credentials, no signing keys, deny-by-default network egress, bounded CPU, memory, time and tokens, a kill switch.
- It cannot install itself into production, raise its own permissions, change quality gates to pass its own patch, or touch real tenant data without a separately approved procedure. Without human review a release stays a candidate.
- Self-expanding never means self-replication or unlimited creation of new agents.

## 9. Security and Zero Trust

Security is designed in, not added later. Order of priority: security and isolation first, then correctness of business effects, then cost, then operability, then performance.

- **Zero Trust**: every request is authenticated and authorized on the server; nothing is trusted because of where it comes from.
- **Tenant isolation** enforced in the database (forced row-level security, composite keys) and in the application, and proven with negative cross-tenant tests.
- **Deterministic business execution**: one database transaction holds the business write, an action receipt with an idempotency key and an outbox event. No external call inside it. Exactly-once delivery to external systems is never promised; consumers are idempotent instead.
- **Least privilege**: the runtime database role owns nothing and cannot bypass row-level security; workspace-scoped identities and permissions; no direct database access for AI agents.
- **Secrets** are never committed, printed or placed in development; no production credentials in development.
- **AI threat model**: prompt injection, tool abuse and data exfiltration are handled in code around the model, never by trusting a prompt. External content (documents, web pages, model output, upstream repositories) is untrusted data.
- **Independent review**: security-critical code (authentication, authorization, tenancy, billing, audit, release gates) is never approved by its own author.
- **Privacy and compliance by design** (planned in depth): data minimization, retention, export and deletion, GDPR and EU AI Act obligations.
- **Supply chain**: exact version pins, lockfile installs, no dependency install scripts, license and advisory checks.

## 10. English-only policy

English is the **only** supported language of SaaS Prototype, permanently (English-Only Amendment V2.2). This covers the user interface, digital assistants, notifications, templates, module manifests, seeds, configuration, evaluations, source code, comments, technical documentation and commit messages.

- There is no locale selector, translation pack or multilingual feature unless the Founder explicitly authorizes one.
- Assistants answer in English even when a user writes in another language; non-English input is not rejected.
- Existing business data, customer content and legal records are never translated or deleted automatically.
- Reports to the Founder stay in Croatian. They are communication with the Founder, not application content.

## 11. Assembly-first open-source reuse

**Reuse first. Assemble first. Build only what is missing. Verify everything.** (Assembly-First Amendment V2.3.)

- Before building a substantial capability, inspect the repository, the integration registry (`docs/INTEGRATIONS.md`) and existing upstream solutions: reuse directly, configure, extend, integrate through an API, or assemble.
- Write custom code only where no suitable solution exists, or where proprietary functionality creates real value: the orchestration engines, tenancy, policy, the module engine and the governed workforce are where our own value lives.
- Every dependency is verified for upstream source, maintenance, license and commercial use rights, known vulnerabilities, compatibility, resource needs and a replacement path, then pinned and recorded.
- Prefer libraries, SDKs and isolated services over copying whole repositories. No overlapping frameworks.
- All functionality is presented under the SaaS Prototype identity. Third-party names do not appear in the product's user-facing surfaces, while mandatory license notices and internal dependency records are preserved.
- Start as a modular monolith (one API, one worker, one PostgreSQL database). Workflow engines, message buses, vector stores, caches and orchestration platforms are introduced only when measurements justify them.
- Progress is measured by verified working functionality, reduced duplication and integration quality, not by lines of code or the number of imported repositories.

## 12. How we work: roles and governance

### Roles

| Role           | Who            | Responsibility                                                                                               |
| -------------- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| **FOUNDER**    | Luka           | vision, priorities, final decisions, approvals, and the only person who integrates into `main`               |
| **RESEARCHER** | Claude Project | strategic planning, research, finding reusable source code and AI models, supervision and independent review |
| **ENGINEER**   | Claude Code    | assembling, integrating, adapting, implementing what is missing, testing and optimizing                      |

Implementation and review are separate: whoever wrote security-critical code does not approve it.

### Git governance

- `main` is the protected default branch and belongs to the Founder alone. Agents never push to, merge into or enable auto-merge on `main`, and never use the Founder's identity.
- Development happens on separate branches: `dev` is the active development branch; `push` is the release candidate that agents advance only after all gates pass and an independent review.
- After each verified phase, the Founder reviews and manually integrates into `main` with his own verified Git identity.
- No force pushes, history rewrites or branch deletions without the Founder's explicit approval. Existing commit authorship stays accurate.

### Synchronization and command management

- GitHub is the single source of truth between the Founder, RESEARCHER and ENGINEER. Every session starts by synchronizing with the repository, not from memory.
- After every phase and milestone, `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` are updated and pushed: completed tasks, branch, commits, verified test results, blockers and next priorities. Unpushed work is reported as not synchronized.
- Every relevant Founder instruction is recorded verbatim in the task registry (`docs/coordination/founder-commands/`), turned into tasks assigned to one role, claimed before work starts and closed only with evidence. Every log entry has a timestamp, task ID, sender, recipient and status.
- Founder decisions override agent proposals.

### Honesty of evidence

- No fake functionality, placeholder integrations or misleading dashboards.
- Every test, scan or benchmark result comes from a real run, with its command and exit code. Unexecuted tests are reported as NOT RUN.
- A component is _implemented_ when real code performs its function, _tested_ when tests actually ran and were recorded, and a _production-ready candidate_ only after all applicable gates pass in a suitable environment. Real production readiness also needs infrastructure, approvals, operational support and an explicit release decision.

## 13. Roadmap: phases F0 to F10

Each phase ends with an exit gate. The next phase starts only after the gate passes and the Founder approves. Architecture Amendment V2.1 groups them as Phase 01 = F0 + F1, Phase 02 = F2, Phase 03 = F3, Phase 04 = F4, and Phases 05 to 10 = F5 to F10.

| Phase                    | Goal                                                                                                                                                     | Exit gate                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F0 Discovery**         | specifications preserved, inventory, repository audit, research, ADRs, risk register                                                                     | real scope and dependencies established                                                                                                                          |
| **F1 Core Foundation**   | toolchain, core API, database migrations, identity, tenancy, roles, audit, outbox                                                                        | isolation and authorization pass negative tests                                                                                                                  |
| **F2 Product Shell**     | landing, sign-in, Founder and tenant shells, provisioning, Universal Module Engine and SDK, template and module registry, module lifecycle, entitlements | two isolated workspaces created automatically; a new module and a new template added without core changes; install, upgrade, disable, migrate and recover tested |
| **F3 First Value**       | genuine industry operations in prioritized modules, modules from two industries in one workspace, customer portal and chat, one complete workflow        | end-to-end tests pass; concurrent requests keep invariants; domain permissions and data boundaries tested                                                        |
| **F4 Digital Workforce** | deterministic workers, model gateway, tool registry, tier 1 to 5 profiles, memory, budgets, approvals                                                    | allowed actions work, forbidden ones are refused; real-model evaluation separate                                                                                 |
| **F5 Reliability**       | durable tasks, leases and checkpoints, health, rehabilitation, quarantine, reclamation, diagnostics                                                      | failure injection, stale fencing and deduplication tests pass                                                                                                    |
| **F6 Learning**          | validated feedback, retrieval, knowledge provenance, forecasting baseline, evaluation registry                                                           | measurable improvement, or a documented no-go without regression                                                                                                 |
| **F7 Expansion**         | isolated engineering sandbox, gap detection, proposals, Git workflow, release gates                                                                      | a new module candidate built through the SDK without production authority; license, security and compatibility checks pass                                       |
| **F8 Scale**             | capacity planner, fairness, quotas, zone simulation, disaster recovery                                                                                   | documented benchmark and restore drill; untested parts named                                                                                                     |
| **F9 Commercial**        | billing, usage, marketplace, more industries and modules by verified demand, integrations                                                                | entitlement and billing reconciliation; business end-to-end tests                                                                                                |
| **F10 Hardening**        | security review, accessibility, documentation, runbooks, release readiness                                                                               | all relevant gates verified; open risks and a release decision                                                                                                   |

**Where we are (on 2026-12-09; always check `docs/PROJECT_STATUS.md` for the current state):** F0 is complete except the traceability matrix and full risk register. The F1 foundation (database roles, forced row-level security, core schema, core libraries, API with sign-in, worker, exit-gate tests) is implemented, independently reviewed and on the release-candidate path. F2 to F4 work exists on development branches but their exit gates are not yet met (no user interface yet, no real-model inference or evaluation). Later phases are in progress on separate branches and are not integrated. **No product feature is usable by a person yet, and production readiness is not claimed.**

## 14. Success criteria

The vision is achieved when these are true and proven by recorded evidence:

1. **Isolation**: no cross-tenant read or write is possible, proven by negative tests at every gate; no privilege escalation by humans or assistants.
2. **Correct effects**: zero duplicated business effects under retries, concurrency and failure injection.
3. **Universality**: new modules and templates are added through documented interfaces without redesigning the core; modules from several industries coexist in one workspace with their own workflows, permissions and data boundaries.
4. **Zero-touch onboarding**: a business owner registers, chooses templates and modules, and reaches a first real business result without engineering help, and can export their data and leave.
5. **Governed workforce**: assistants complete allowed tasks reliably, refuse forbidden ones, stay within budgets, and request approval where required.
6. **Measurable AI value**: model and learning changes show measured improvement in business outcomes against a baseline, within cost and latency budgets, or are rolled back.
7. **Resilience**: failures are detected, contained and recovered within defined bounds; restore drills succeed; unsafe states are quarantined.
8. **Controlled growth**: new module candidates are produced by the expansion engine through the SDK and reach production only through human-approved release gates.
9. **Commercial sustainability**: entitlements match billing; per-tenant inference cost is known and controlled.
10. **Truthful catalog and records**: the catalog lists only what really works; status documents match the repository.

## 15. Non-goals

What SaaS Prototype deliberately is **not**:

- **Not a fixed catalog.** We do not aim for a target number of modules, and we never ship modules that differ only in name.
- **Not a chatbot product.** Conversation is an interface; the value is reliable business actions.
- **Not an autonomous system without oversight.** AI never holds authority, never modifies its own permissions, never deploys itself to production, and never changes core security code unsupervised.
- **Not multilingual.** English is the only product language unless the Founder decides otherwise.
- **Not a from-scratch rewrite of solved problems.** We assemble proven components and build only what is missing.
- **Not a single-industry vertical.** The architecture is never locked to one industry, even when the first market launch focuses on one.
- **Not a promise of exactly-once delivery to external systems**, unlimited capacity, or infallible AI.
- **Not a microservices platform from day one.** Distributed services appear only when workload, isolation, reliability or scaling measurements justify them.
- **Not a host for arbitrary third-party code** with core or tenant privileges.
- **Not production-ready by declaration.** Readiness is earned through gates, evidence, review and the Founder's release decision.

---

_Research. Reuse. Build. Verify. Optimize. Document. Evolve._
