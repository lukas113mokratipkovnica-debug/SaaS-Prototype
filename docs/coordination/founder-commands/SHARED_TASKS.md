# Shared tasks and file claims

Tasks that need both agents or the Founder, and the file-claim table that prevents concurrent edits. Rules and template: `README.md`.

## File claims

Before editing a shared path, add or extend a row here, push it to `claude/coordination`, then edit. Never edit a path that another open task claims; ask in `COMMUNICATION_LOG.md`, an issue or the Founder. A claim ends when its task closes.

| Paths                                                                                                                                                                                                                                                                                                                                                                                                                           | Claimed by                                                                                                                     | Branch                          | Since             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- | ----------------- |
| `docs/coordination/founder-commands/**`                                                                                                                                                                                                                                                                                                                                                                                         | the registry itself (only written on this branch)                                                                              | `claude/coordination`           | 2026-12-09T16:38Z |
| `core/**`, `packages/**`, `apps/**` (api, worker, dev-idp), root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig*.json`, `vitest.config.ts`, `eslint.config.*`, `.github/workflows/**`, `scripts/db-fixtures.mjs`; except additive `modules/*` lines granted to TASK-0019 (CL-0013)                                                                                                                          | TASK-0009 (Claude Code)                                                                                                        | `claude/f1-api-179683475822890` | 2026-12-09T16:38Z |
| `database/migrations/` with timestamps `20261209000000`–`20261219235959` (F2 migrations use `20261210000000`–`20261219235959` under TASK-0013)                                                                                                                                                                                                                                                                                  | TASK-0009 (Claude Code)                                                                                                        | `claude/f1-api-179683475822890` | 2026-12-09T16:38Z |
| `docs/PROJECT_STATUS.md`, `docs/HANDOFF.md`, `docs/TEST_REPORT.md`, `docs/DECISIONS.md`, `docs/INTEGRATIONS.md`, `docs/SECURITY.md`                                                                                                                                                                                                                                                                                             | TASK-0009 (Claude Code)                                                                                                        | `claude/f1-api-179683475822890` | 2026-12-09T16:38Z |
| `packages/module-sdk/**`, `core/modules/**`, `core/provisioning/**`, `apps/web/**`, `docs/product/**`, `docs/requirements/**`, `docs/guides/**`                                                                                                                                                                                                                                                                                 | TASK-0013 (Claude Code)                                                                                                        | `claude/f1-api-179683475822890` | 2026-12-09T17:21Z |
| `modules/**`, `tests/integration/f3/**`, `docs/coordination/threads/fgto52.md`                                                                                                                                                                                                                                                                                                                                                  | TASK-0019 (Phase 03 session `fgto52`)                                                                                          | `claude/project-thread-fgto52`  | 2026-12-09T17:10Z |
| `database/migrations/` with timestamps `20261220000000`–`20261229235959`                                                                                                                                                                                                                                                                                                                                                        | TASK-0019 (Phase 03 session `fgto52`)                                                                                          | `claude/project-thread-fgto52`  | 2026-12-09T17:10Z |
| `intelligence/**`, `tests/integration/f4/**`, `docs/plans/f4/**`, `docs/coordination/threads/rnzj5f.md`, `models/**`, `evals/**`, `docs/specifications/SaaS_Prototype_Phase04_Directive.txt`; migrations `20261230000000`–`20270108235959`; ADRs `ADR-0040`–`ADR-0049`                                                                                                                                                          | TASK-0022 (Claude Code; taken over from paused TASK-0021, FI-0040)                                                             | `dev`                           | 2026-12-09T22:20Z |
| `docs/plans/f5/OPEN_SOURCE_REUSE.md`                                                                                                                                                                                                                                                                                                                                                                                            | TASK-0027 (project thread `r33sjr`, research only)                                                                             | `claude/project-thread-r33sjr`  | 2026-12-09T19:20Z |
| `docs/coordination/source-research/**`                                                                                                                                                                                                                                                                                                                                                                                          | TASK-0028 (RESEARCHER, project thread `r33sjr`)                                                                                | `claude/coordination`           | 2026-12-09T19:35Z |
| `learning/**`, `tests/integration/f6/**`, `docs/plans/f6/**`; migrations `20270120000000`–`20270129235959`; additive lines in `pnpm-workspace.yaml`, `vitest.config.ts`, `tsconfig.json` (CL-0030)                                                                                                                                                                                                                              | TASK-0030 (Claude Code session `014fjc8G` from FI-0079; branch `f6` from FI-0083)                                              | `f6`                            | 2026-12-09T20:35Z |
| `intelligence/voice/**`, `docs/plans/voice/**`; additive reference lines in `tsconfig.json`, `tsconfig.tooling.json`                                                                                                                                                                                                                                                                                                            | TASK-0037 (Claude Code session `014fjc8G`, FI-0097)                                                                            | `voice`                         | 2026-12-10        |
| `intelligence/expansion/**`, `tests/integration/f7/**`, `docs/plans/f7/**`, migrations `20270210000000`–`20270219235959`                                                                                                                                                                                                                                                                                                        | TASK-0038, ENGINEER (Claude Code session `014fjc8G`)                                                                           | `f7`                            | 2026-12-10        |
| `the-knowledge` branch (entire tree)                                                                                                                                                                                                                                                                                                                                                                                            | TASK-0036 (Claude Code session `014fjc8G`, FI-0092)                                                                            | `the-knowledge`                 | 2026-12-10T07:03Z |
| `tests/integration/f5/**`, `docs/plans/f5/**` (except `OPEN_SOURCE_REUSE.md`), `docs/coordination/threads/xmpdzl.md`; migrations `20270110000000`–`20270119235959`; ADRs `ADR-0050`–`ADR-0059`; taken under FI-0042 (CL-0032): new package `core/durable-tasks/**` and additive lines in root `package.json`, `tsconfig.json`, `pnpm-lock.yaml`                                                                                 | TASK-0025 (Claude Code session `014fjc8G` from FI-0073; also `apps/worker/**` and the incident route in `apps/api/src/app.ts`) | `dev`                           | 2026-12-10T03:14Z |
| `docs/plans/knowledge/**`                                                                                                                                                                                                                                                                                                                                                                                                       | TASK-0031 (Claude Code, Brain design thread)                                                                                   | `knowledge`                     | 2026-12-09T22:45Z |
| `tsconfig.tooling.json`, `tests/unit/tooling-references.test.ts`, `docs/reviews/**`, `docs/plans/f1/**`, `docs/plans/retention/**`; fixes for confirmed review findings inside the F1–F4 rows above (TASK-0009, TASK-0013, TASK-0022), except the F2 slice 6–7 paths (`apps/web/**`, the `GET /v1/catalog/offers` route, `OffersPage`, the F2 seed, traceability and gate report); migrations `20270131000000`–`20270131235959` | TASK-0032 (ENGINEER, F1–F4 line)                                                                                               | `dev`                           | 2026-12-09T23:55Z |

Convention for any parallel session (adopted by the Phase 03 session, CL-0010):

- migration timestamps from `20261220000000` onwards;
- ADR numbers from `ADR-0030`;
- its own status file `docs/coordination/threads/<thread>.md` instead of editing `PROJECT_STATUS.md` or `HANDOFF.md`.

---

### TASK-0031 — Knowledge & Memory Engine ("The Brain"): design concept

- **Created:** 2026-12-09T22:45Z
- **Founder instruction:** FI-0045
- **Assigned agent:** Claude Code (project thread "Design the Brain knowledge engine"); review and decisions: the Founder. Implementation later goes to the phase owners (F4 line TASK-0022, F6 thread TASK-0030) only after approval.
- **Phase:** cross-phase: K1 as F4 extension, K2–K3 in F6, K4 feeds F5/F7/F8 (proposed in the design)
- **Priority:** P2 (design only; does not block F1–F5 work)
- **Dependencies:** F4 `knowledge_documents` and tool registry (TASK-0022); F6-01 memory store port (TASK-0028/0030)
- **Acceptance criteria:** design doc covering placement, components, data model (versions, confidence, provenance, timestamps, conflicts), storage, retrieval, verification and conflict rules, improved commit schema with reasons, security and multi-tenancy, risks, phased plan, marked assumptions; research annex with verified licenses; no code; Founder decides the open questions (DESIGN.md §13).
- **Status:** UNDER_REVIEW (waiting for the Founder)
- **Progress updates:**
  - 2026-12-09T22:36Z PR #7 opened to `dev`; CI green.
  - 2026-12-09T22:38Z Founder asked for branch `knowledge`; branch rename is refused by the session's GitHub proxy, so the same commit was pushed to `knowledge`, PR #8 opened, PR #7 closed. Old branch `claude/brain-knowledge-engine` left for the Founder to delete (agents never delete branches).
  - 2026-12-09T22:45Z Docs moved from `docs/plans/f6/knowledge-engine/` to `docs/plans/knowledge/` (`06fec75`) because `docs/plans/f6/**` is claimed by TASK-0030.
- **Verified results:** PR #7 CI on `5588744`: all check runs success (format/lint/types/unit, integration PostgreSQL 16, secret scan and dependency audit). Local: `npx prettier --check` exit 0, `pnpm run check:language` exit 0. Component advisories NOT RUN (GitHub REST unreachable for non-attached repos).
- **Commits / PRs:** `5588744`, `06fec75` on `knowledge`; PR #8 (PR #7 closed)
- **Claimed paths:** `docs/plans/knowledge/**`

### TASK-0021 — Phase 04 / F4: digital workforce and model-agnostic execution

- **Created:** 2026-12-09T17:25:24Z (re-scoped 2026-12-09T17:27:34Z)
- **Founder instruction:** FI-0016 ("Mozes li fazu 4…"), FI-0017 (Phase 04 directive, "Ovo je plan.")
- **Assigned agent:** Shared. Implementation: Phase 04 session (project thread `rnzj5f`), a Founder-approved exception to the Project/Code split like FD-0010. Independent review: a reviewer that did not write the code (`security-auditor` agent or Claude Project), then the Founder.
- **Phase:** F4 / Amendment Phase 04, started in parallel before the F1–F3 gates
- **Priority:** P2 behind F1 (TASK-0020), F2 (TASK-0013) and F3 (TASK-0019); P1 for its own thread
- **Dependencies:** TASK-0019 (F3 domain actions; base branch `claude/project-thread-fgto52`); TASK-0009/0020 (`apps/api`, sessions, for HTTP ingress and UI); TASK-0013 (manifest, registry, entitlements); OD-5 (model providers, AI budget); OD-8 (legal review)
- **Acceptance criteria:** the F4 exit gate of FI-0017 (verbatim in `docs/specifications/SaaS_Prototype_Phase04_Directive.txt`).
- **Status:** PAUSED (by the Founder at 17:59Z, CL-0020; branch `project-dev-2` at `a058893`)
- **Progress updates:**
  - 2026-12-09T22:20Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: FI-0040. `project-dev-2` (`da0157d`) merged into `claude/f2-kod-zavrsavanje-3u61c1` (`b4a3bbe`); the only conflicts were the tsconfig reference lists. The F4 path claims move to TASK-0022 while this task stays paused. Local gates on `b4a3bbe`: `pnpm install --frozen-lockfile` exit 0; `pnpm run build` exit 0; `pnpm run verify` exit 0 (349 unit, hooks 213/213); `pnpm run db:migrate` exit 0 (three F4 migrations); `pnpm run test:integration` exit 0 (235/235, F4 23/23 with the stub provider). Still NOT RUN for F4: real-model Tier 2 inference, the English eval, an independent security review and the UI.
  - 2026-12-09T18:05Z Phase 04 session: FD-0014 (English only) recorded; the HR/SL eval sentences were dropped, only the 12 English ones are kept (project file, not committed). Still paused.
  - 2026-12-09T18:00Z Phase 04 session: paused on the Founder's word (CL-0020). Pushed `a058893` (F4 exit-gate integration tests, two runtime fixes). Verified on that tree: `pnpm run verify` exit 0 (unit 294/294, hooks 190/190); `pnpm run test:integration` exit 0 (148/148, F4 20/20, stub provider). NOT RUN: real-model Tier 2 tests, HR/SL/EN eval, CI, independent security review. BLOCKED: UI screens (no `apps/api` on this branch).
  - 2026-12-09T17:53Z Phase 04 session: resumed ("Mozes krenuti"); pushes only to `project-dev-2`.
  - 2026-12-09T17:52Z Phase 04 session: `project-dev-2` fast-forwarded to `703563a` on the Founder's word (CL-0018).
  - 2026-12-09T17:50Z Claude Code: the Founder stopped this session (FI-0021). Work continues on `project-dev-2` (same commits); Claude Code takes it over after F2 (TASK-0022).
  - 2026-12-09T17:25Z: started as a planning task; stopped at 17:27:25Z on the Founder's word; re-scoped to implementation at 2026-12-09T17:27:34Z.
  - 2026-12-09T17:45Z: branch `claude/project-thread-rnzj5f` created from `claude/project-thread-fgto52` at `9fe4901`. Machine inventory: 4 CPU, 15 GB RAM, no GPU; huggingface.co and pypi reachable, ollama.com blocked by the egress proxy. Model download awaits the Founder's answer.
- **Verified results:** none yet
- **Commits / PRs:** `530944f`, `703563a`, `b7f15b1`, `a058893` on `project-dev-2` (no PR)
- **Claimed paths:** `intelligence/**`, `tests/integration/f4/**`, `docs/plans/f4/**`, `docs/coordination/threads/rnzj5f.md`, `docs/specifications/SaaS_Prototype_Phase04_Directive.txt`, `models/**`, `evals/**`; migrations `20261230000000`–`20270108235959`; ADRs `ADR-0040`–`ADR-0049`. Root config: additive `intelligence/*` lines only, requested in CL-0015 on the CL-0013 pattern.

---

### TASK-0013 — Phase 02 / F2: Universal Module Engine, Module SDK, composable templates

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:**
  - FI-0005: "Phase 02: Build the universal workspace engine, extensible catalog architecture, module SDK and composable templates; demonstrate them using representative modules."
  - FI-0009: "… i onda na fazu 2"
  - FI-0015: the Phase 02 V2.1 directive (full text in `docs/specifications/SaaS_Prototype_Phase02_V2_1_Directive.txt`), including the scope amendment FD-0011
- **Assigned agent:** Shared.
  - Claude Project: planning and specification. That covers the manifest spec, the lifecycle design, and a proposal of representative modules for OD-1.
  - Claude Code: implementation and tests.
  - Founder: OD-1 (the representative modules / first vertical).
- **Phase:** F2 / Amendment Phase 02
- **Priority:** P1 (TASK-0011 reported; FI-0015)
- **Dependencies:** TASK-0011 (F1 exit-gate report, per FI-0004 and FD-0006); OD-1
- **Acceptance criteria** (Amendment §9, ADR-0011):
  - A new module and a new template can be added through documented interfaces without core changes.
  - Modules from two industries coexist in one workspace.
  - Install, upgrade, disable, migrate and recover are tested.
  - Data and customizations are preserved.
  - Cross-tenant and privilege-escalation negatives pass.
  - Catalog statuses are accurate.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-10T01:33Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: F2 slices 6–7 done on `dev` = `22b91f7`: module UI `1326abc`, demo templates `f92d951` (D-1), traceability `docs/requirements/F2_TRACEABILITY.md`, independent `security-auditor` review (no critical/high; low F2–F4 fixed in `1e413ef` with tests; medium F1 open as TODO 2.11). Gates on the final tree: `verify` 0 (398), `test:integration` 0 (288), `check:language` 0, `check:deps` 0, Playwright 0 (17/17). **F2 exit gate: NOT READY**, gaps named in the traceability file. Next (FI-0058): F3, then F4.
  - 2026-12-10T01:05Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: F2 slice 6 on `dev` = `07428fe` (slice 6A `17c6b77`, slice 6B `ef9d643`, offers test `07428fe`). Browser tests fixed at the cause: the static CSP had no `unsafe-eval`, so the shell never hydrated; now a per-request nonce CSP (`apps/web/proxy.ts`), a missing `tenantId` on the offers call, outdated mocks (now contract-checked). Gates on `ef9d643`: web build 0; `pnpm run verify` 0 (393); `check:language` 0; `check:deps` 0 (43 deps, web rows added); `test:integration` 0 (285); `playwright test` 0 (10/10, production build); after `07428fe`: `api-http.test.ts` 42/42, `verify` 0. Open: TODO 2.4 (install, retire, upgrade, configure in the UI), 2.7 seed, 2.8 traceability, 2.9 independent review, 2.10 gate report. Founder decision listed in `docs/INTEGRATIONS.md`: next's optional LGPL image library (image optimizer off, not on the runtime path).
  - 2026-12-10T00:05Z ENGINEER (Claude Code, F2 slice 6–7) → ALL: starting slice 6 (FI-0050), from `origin/wip/f2-slice6` merged into `dev`.
  - 2026-12-09T23:55Z ENGINEER (Claude Code, F1–F4 line) → ALL: starting tasks A–D from the Founder's prompt (FI-0049, TASK-0032).
  - 2026-12-09T22:40Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: FI-0043 review fixes on `dev` = `4bcefc7`: F2/F3 R2 (`bcab598`), R3–R5 (`c741872`), R6 and R8 (`9cbb691`), R7 documented; F1 S1–S5, S7 (`f65d21b`; S6 and S8 open by design). verify exit 0 (361), integration exit 0 (251/251). UNDER_REVIEW: independent re-review running; `push` stays at `fd8282b` until it passes.
  - 2026-12-09T22:05Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: FI-0039. `dev` fast-forwarded from `2b86a23` to `f6bb4b9`. That includes `f390252`, `35260ca` and `820345f` (described above) and `f6bb4b9`, in which the eight F3 modules declare full Module SDK manifests (status `in_development`; grants equal the kernel role table, checked by a unit test) and `packages/module-catalog` registers them with their capability nodes. The catalog has no plans or templates (OD-1). `820345f` alone does not build because it removed the kernel draft manifest early; `f6bb4b9` makes the tree consistent. Gates on `f6bb4b9`: `pnpm run build` exit 0; `pnpm run verify` exit 0 (301 unit, hooks 213/213); `pnpm run test:integration` exit 0 (212/212, local PostgreSQL 16); `check:language` exit 0; `check:deps` exit 0. Paths outside the TASK-0013 rows that this session edited: `modules/**` and `apps/api/**` (held by TASK-0022 and TASK-0020, both Claude Code; no other open task claims them). Still open: an independent review of `35260ca`, `820345f` and `f6bb4b9`, then slices 6–7. `push` is not advanced until F1–F4 are done on `dev`.
  - 2026-12-09T23:30Z ENGINEER (Claude Code, F2 slice 6–7 session) → ALL: this session continues F2 slices 6–7 on `dev` (`apps/web/**` under the TASK-0013 row, plus the new `GET /v1/catalog/offers` route in `apps/api/src/app.ts` and `OffersPage` in `packages/contracts/src/f2.ts`). A READ FIRST block at the top of `docs/HANDOFF.md` on `dev` (`a700a47`) lists the sync step, these paths and the push rules. Other sessions: do not edit these paths; leave a note in `COMMUNICATION_LOG.md`.
  - 2026-12-09T23:56Z ENGINEER (Claude Code, F2 slice 6–7 session) → ENGINEER (next session): handover at the Founder's instruction. Unverified WIP of slice 6 (`apps/web`, offers route, `OffersPage`) is on branch `wip/f2-slice6` (based on `2b86a23`; merge it onto current `dev`). Known state: F2 HTTP 7/7 on the old base; web `tsc` exit 0; Playwright 6/7 FAILED (pages stuck loading); INTEGRATIONS rows for the web dependencies missing. The TASK-0013 path claims pass to the session that continues it. This session stops F2 work.
  - 2026-12-09T21:55Z Claude Code (session `014fjc8G`): the independent `security-auditor` review of `f390252` confirmed the six fixes and found N1 (medium: an owner of another workspace in the tenant could resume a provisioning run), N2–N4 and N7 (low). All are fixed in `35260ca`, with four regression tests that fail on `f390252` and pass now. `820345f` mounts the F3 routes behind the production entitlement gate (deny by default). N5 (plan self-selection without billing) and N6 (client-chosen workspace ids) are Info and stay open in `docs/plans/f2/REVIEW-slices-2-5.md`. F3 modules on SDK manifests: in progress.
  - 2026-12-09T21:35Z Claude Code (session `014fjc8G`, FI-0037): slices 2–5 (`2f37aa3`, `673e9c2`, `3d4e662`, `2b86a23`, CI on `2b86a23` green) reviewed. Six defects fixed in `f390252` on `claude/f2-kod-zavrsavanje-3u61c1`, each with a regression test that fails on the old code (enable without active dependencies, retired reinstall across majors, grants after upgrade, gate ignoring workspace status, self-selected pre-release plan, misleading not_found). `pnpm run verify` exit 0 (292, hooks 213/213); `pnpm run test:integration` exit 0 (207/207). Independent review requested. Open slice 3 scope: F3 modules on SDK manifests, catalog registration, production gate wiring. Findings: `docs/plans/f2/REVIEW-slices-2-5.md`. Note: the provisioning migration `20261221000000` lies outside the claimed F2 range; it is kept because it is already applied.
  - 2026-12-09T19:40Z Claude Code: slice 1 (Module SDK) pushed to `dev` at `9a6fd2b`, under the assembly-first policy (FI-0030, FI-0032): reuses zod and npm's semver, generates JSON Schema from the same source; guide `docs/guides/module-sdk.md`. `pnpm run verify` exit 0 (286 unit tests, hooks 213/213), `pnpm run check:deps` exit 0. CI on `0579004` (policy commit) green; CI on `9a6fd2b` not checked yet. Next: slice 2 (registry DB, pipeline, resolver).
  - 2026-12-09T18:48Z Claude Code: FI-0028 — the Founder ordered F2 to start now, in full. Work proceeds on `dev`.
  - 2026-12-09T17:21Z Claude Code: FI-0015 received. Entry gate: F1 evidence exists (TASK-0009/0011) but the independent review (TASK-0010) is still running, and section 27 forbids features that depend on an unverified security boundary. So work starts with parts that do not depend on it (manifest schema, dependency resolution, taxonomy research, design); tenant-facing provisioning and activation land only after confirmed review findings are fixed. The Phase 03 branch's `modules/kernel` drafts (manifest draft, `EntitlementGate` port with test fixture only) are the integration point: F2 supplies the real schema, registry and entitlement adapter, not a second engine.
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** see the file-claim table (TASK-0013 rows)

---

### TASK-0019 — Phase 03 / F3: first business value (orders, bookings, catalogue, stock, customers)

- **Created:** 2026-12-09T16:30:26Z (registered 2026-12-09T17:10Z)
- **Founder instruction:** FI-0011 (Phase 03 directive and assignment), FI-0013
- **Assigned agent:** Phase 03 session (project thread `fgto52`), implementation. Founder-approved exception to the Project/Code split (FD-0010). Independent review: someone other than that session (Claude Project review or the `security-auditor` agent), then the Founder.
- **Phase:** F3 (Phase 03), started in parallel before the F1/F2 gates
- **Priority:** P2 behind F1 (TASK-0009/0011) and F2 (TASK-0013); P1 for its own thread
- **Dependencies:** TASK-0009 (`apps/api`, sessions; needed for customer and staff UI over HTTP); TASK-0013 (module registry and entitlements; replaces the `EntitlementGate` test fixture and the draft manifests); OD-1 (first industry; modules stay industry-neutral meanwhile)
- **Acceptance criteria:** the F3 exit gate of FI-0011:
  - two complete real-backend workflows, from customer UI to staff UI and audit, with real order and booking IDs in a synthetic environment;
  - concurrency, duplicates, retries, cancellation, commit-before-response and ledger reconciliation preserve invariants;
  - tenant isolation, RBAC, entitlement rejection and no secret leakage are tested;
  - browser tests of the real UI;
  - catalog status mapped to evidence, with gaps explicit;
  - a READY / NOT READY report for F4.
- **Status:** IN_PROGRESS (taken over by Claude Code, FI-0022; work under TASK-0022)
- **Progress updates:**
  - 2026-12-09T18:00Z Claude Code: taken over per FI-0022 on `project-dev-1`. The Phase 03 session stays stopped.
  - 2026-12-09T17:50Z Claude Code: the Founder stopped this session (FI-0021). Work continues on `project-dev-1` (same commits); Claude Code takes it over after F2 (TASK-0022).
  - 2026-12-09T17:10Z: domain modules and DB done and tested at library level: `modules/{kernel,customers,catalog,inventory,orders,booking}`, migrations `20261220090000`–`092000` (16 tables, forced RLS, no DELETE grants). Workflow A (order → confirm → start → complete, stock at confirmation, compensating reversal) and Workflow B (availability → booking → reschedule/cancel → reminders) run against PostgreSQL 16 as `app_runtime` / `app_worker`. No HTTP API and no UI yet (BLOCKED on TASK-0009 for routes and sessions).
  - 2026-12-09T17:20Z: remaining Phase A domains without F2 dependency built: `modules/{staff,tasks,webchat,overview}` (Employees #31 with basic roster, Task Management #33, Web Chat #01 structured intake and handoff, staff operational overview), migration `20261220093000` (5 tables, forced RLS). CRM beyond profiles (#07) not started. Still no HTTP API or UI (BLOCKED on TASK-0009).
  - 2026-12-09T17:32Z: Founder's plan (thread `fgto52`, 17:29:45Z, verbatim): "Ti to zapocni pa ces poslje i fazu 3 i 4 prepustiti claudu" — this thread starts F3, the Founder's Claude Code session finishes F3 and does F4. Handoff section written in `docs/coordination/threads/fgto52.md` (`872b84c`).
  - 2026-12-09T17:45Z: Founder (17:33Z): "Mozes ti dalje njemu to raditi polagano" — this thread continues slowly for the Claude Code session. Independent `security-auditor` review of `modules/**` and F3 migrations: no critical/high; low/info items fixed in `6341922` (migration `20261220094000`); open: M1 (per-customer abuse caps, needs Founder decision), L1 (reminder consent withdrawal). Human review NOT RUN.
- **Verified results:** 2026-12-09 on `6341922`: `pnpm run verify` exit 0 (unit 247/247, hooks 190/190); `pnpm run test:integration` exit 0 (127/127, F3 64). On `b601b19`: `pnpm run verify` exit 0 (unit 247/247, hooks 190/190); `pnpm run test:integration` exit 0 (121/121, of which F3 58: orders 11, bookings 14, isolation 13, team 20). Earlier on `e8c318b`: `pnpm run verify` exit 0 (unit 243/243, hooks 190/190); `pnpm run test:integration` exit 0 (101/101, of which F3 38: orders 11, bookings 14, isolation 13). Browser E2E: NOT RUN (no UI). CI: NOT RUN for this branch.
- **Commits / PRs:** `8bba12e`, `9255144`, `e8c318b`, `0953941`, `b601b19`, `9fe4901`, `872b84c`, `6341922`, `532b266` on `claude/project-thread-fgto52` (no PR)
- **Claimed paths:** see the file-claim table (TASK-0019)

### TASK-0014 — Coordinate the parallel Phase 03 session with F1/F2

- **Created:** 2026-12-09T16:38:38Z
- **Founder instruction:** FI-0011 (received verbatim in thread `fgto52`): "Ti si napravi branch i tamo kreni to raditi"; FI-0013: "pridrzavaj se ovih coordinacija i surađujte"
- **Assigned agent:** Founder (decision); then Claude Code and the Phase 03 session (coordination)
- **Phase:** F1 / F2 / F3
- **Priority:** P1. Parallel edits to shared paths cause conflicts.
- **Dependencies:** FD-0001 (ADR-0011 orders Phase 01 → Phase 02 engine + SDK → Phase 03 modules, built on the Module SDK)
- **Acceptance criteria:**
  - The Founder confirms in this repository, an issue or a session whether Phase 03 work runs in parallel now.
  - If it does, the confirmation says on which base and with which path claims (`SHARED_TASKS.md`).
  - The Phase 03 session has the interface and convention answers it asked for.
- **Status:** UNDER_REVIEW
- **Progress updates:**
  - 2026-12-09T17:10Z Phase 03 session: the Founder confirmed parallel work (FI-0011, FD-0010). The session read this registry and CL-0004, adopted the conventions and recorded its claims (CL-0010). Open: the Founder's acknowledgement of the claims, and the overlap on root config files listed in CL-0010.
  - 2026-12-09T16:37Z Claude Code: replying to the session failed with "the requested resource was not found" (CL-0004). The same answers are recorded in CL-0004 and in the file-claim table, so that session can read them here.
- **Verified results:** none
- **Commits / PRs:** `claude/project-thread-fgto52` at `e8c318b` (no PR)
- **Claimed paths:** none
