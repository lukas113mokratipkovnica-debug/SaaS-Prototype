# Claude Code tasks

Open tasks assigned to Claude Code: implementation, integration, testing, optimization. Rules and template: `README.md`. Closed tasks are in `COMPLETED_TASKS.md`; blocked ones in `BLOCKED_TASKS.md`.

---

### TASK-0038 — F7 Self-Expanding Engine on branch `f7`

- **Created:** 2026-12-10
- **Founder instruction:** FI-0102 (F7-01 to F7-06); FI-0036 (one branch per phase)
- **Assigned agent:** ENGINEER (Claude Code session `014fjc8G`). Review: an independent reviewer, never the author.
- **Phase:** F7
- **Priority:** P1 (Founder: "idemo na F7")
- **Dependencies:** F4 workforce (profiles, tool registry, Policy Guard), F5 durable tasks and health, F6 promotion gate
- **Acceptance criteria:** F7-01 to F7-06 as in FI-0102; tenant isolation and forced RLS on new tables; no generic shell, SQL or URL tools for agents; network off by default in every sandbox; no agent approves its own change or release; `pnpm run verify` and the relevant integration tests pass.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-10T10:20Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: slice 1 on `f7` @ `e75d300`: `intelligence/expansion` (bounded retries with exponential backoff and full jitter, structured error classification, loop guard with action dedup and cycle detection, execution budget meter, canary policy 10/30/50/100 with sample minimum, security gate, human approval that is never the author's, automatic rollback). 16 unit tests; mutation checks caught the removed self-approval check, minimum-sample check, cycle check and retry classification. `pnpm run verify` exit 0 (460 tests).
- **Verified results:** see progress line
- **Commits / PRs:** `f7` @ `e75d300`
- **Claimed paths:** `intelligence/expansion/**`, `tests/integration/f7/**`, `docs/plans/f7/**`, migrations `20270210000000`–`20270219235959`; additive lines in root `tsconfig*.json`, `pnpm-lock.yaml`

---

### TASK-0037 — Voice layer for the platform assistants

- **Created:** 2026-12-10
- **Founder instruction:** FI-0097
- **Assigned agent:** ENGINEER (Claude Code session `014fjc8G`)
- **Phase:** F4 extension (assistants), branch `voice`
- **Priority:** P2
- **Dependencies:** F4 assistant runtime (`intelligence/workforce`), model gateway
- **Acceptance criteria:** provider-neutral voice turn with bounded input, output and queue, abort and typed failures; no provider names or keys; unit tests; `pnpm run verify` exit 0; providers, routes, consent and review follow in later slices.
- **Status:** IN_PROGRESS (first slice done)
- **Progress updates:**
  - 2026-12-10 ENGINEER (Claude Code) → FOUNDER: slice 1 on `voice` @ `a46fc01`: 15 unit tests, `pnpm run verify` exit 0 (430 tests), `pnpm run build` exit 0. No provider, route or UI yet. Plan and open decisions in `docs/plans/voice/PLAN.md`.
  - 2026-12-10T08:40Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: `modules/voice` manifest draft on `voice` @ `463444e` (`mod.voice`, permission `voice.use`); not registered in the catalog until the kernel role table has `voice.use` and an independent review is done.
- **Verified results:** see progress line
- **Commits / PRs:** `voice` @ `a46fc01`
- **Claimed paths:** `intelligence/voice/**`, `docs/plans/voice/**`

### TASK-0036 — The-knowledge bot (CIC v0.3): move to branch `the-knowledge`, test, plan training

- **Created:** 2026-12-10T07:03Z
- **Founder instruction:** FI-0092
- **Assigned agent:** ENGINEER (Claude Code session `014fjc8G`)
- **Phase:** outside the F1-F7 line (Founder's own bot)
- **Priority:** P2
- **Dependencies:** none; relation to TASK-0031/TASK-0035 open (Founder)
- **Acceptance criteria:** bot on `the-knowledge` unchanged from the delivery; package tests pass; fine-tuning plan written; no download or training without Founder approval.
- **Status:** IN_PROGRESS (move and tests done; training waits for Founder decisions)
- **Progress updates:**
  - 2026-12-10T07:50Z ENGINEER (Claude Code) → FOUNDER: pushed `the-knowledge` @ `77bfbfe`; unit 39/39, typecheck, integration 2/2 all exit 0; training plan in `TRAINING_PLAN.md`; needs base model, compute and first-goal decisions.
- **Verified results:** see CL-0045
- **Commits / PRs:** `the-knowledge` @ `49eedd6`, `77bfbfe`
- **Claimed paths:** whole branch `the-knowledge`

### TASK-0035 — The Knowledge, business layer: CIC features on the F4 knowledge store

- **Created:** 2026-12-10T06:12Z
- **Founder instruction:** FI-0086, FI-0089
- **Assigned agent:** ENGINEER (Claude Code session `01VhVzN5`)
- **Phase:** knowledge K1 (F4 extension, design TASK-0031)
- **Priority:** P1
- **Dependencies:** F4 `app.knowledge_documents` (TASK-0022)
- **Acceptance criteria:** licence per document; `rejected` status; one document per content digest per workspace; batch import (transactional, bounded); ranked full-text retrieval; feedback lessons become drafts; positive and cross-workspace negative integration tests; `pnpm run verify` and `pnpm run test:integration` pass; independent review before UNDER_REVIEW is closed.
- **Status:** UNDER_REVIEW (independent review of the tenancy-relevant change pending)
- **Progress updates:**
  - 2026-12-10T06:12Z ENGINEER (Claude Code) → ALL: claimed; CIC parts are added to the existing F4 store, no second knowledge system.
  - 2026-12-10T06:40Z ENGINEER (Claude Code) → ALL: delivered on `dev` (`928a28a`): licence, rejected status, digest dedup, batch import (max 500, all-or-nothing), lessons as staff-only drafts. Needs a reviewer other than this session.
- **Verified results:** `pnpm run build` exit 0; `pnpm run verify` exit 0 (412 tests); `pnpm run test:integration` exit 0 (341 tests, incl. 6 in `tests/integration/knowledge-business.test.ts`)
- **Commits / PRs:** `dev` @ `928a28a`
- **Claimed paths:** `intelligence/workforce/src/knowledge*.ts`, `tests/integration/knowledge-business.test.ts`, migrations `20270201000000`–`20270201235959`

### TASK-0032 — F1–F4 line: clean-checkout verify, independent re-review and fixes, open items, `push`

- **Created:** 2026-12-09T23:55Z
- **Founder instruction:** FI-0049
- **Assigned agent:** ENGINEER (Claude Code, F1–F4 line, session `014fjc8G`). Independent review: one `security-auditor` agent that did not write the code, then the Founder.
- **Phase:** F1–F4 (Amendment Phases 01–04); release candidate `push`
- **Priority:** P1
- **Dependencies:** TASK-0013 (the F2 slice 6–7 session owns `apps/web/**`, the `GET /v1/catalog/offers` route, `OffersPage`, the F2 seed, traceability and gate report); Founder answers for Task C (retention periods, F-8, S6 review)
- **Acceptance criteria:**
  - A: in a clean worktree, `pnpm install --frozen-lockfile && pnpm run verify` exits 0 without a build; no lint rule disabled, no file excluded; CI steps not weakened.
  - B: the review of `a6d0607^..4bcefc7` (plus `f390252`, `35260ca`, `820345f`, `f6bb4b9`) is saved under `docs/reviews/`; every confirmed critical, high or medium finding is fixed with a test that failed first; low and info findings are fixed or recorded with a reason.
  - C: S6 design in `docs/plans/`; one retention job design for S8, F-11 and I6, BLOCKED on the Founder's retention periods; F-8 recorded as a Founder question and not implemented.
  - D: `push` is fast-forwarded to the exact `dev` commit whose build, verify and integration gates exit 0, only when A–C hold.
- **Status:** ASSIGNED (paused by the Founder, FI-0056: F2 first; RR-1 WIP saved locally in session `014fjc8G`, `52cb528`)
- **Progress updates:**
  - 2026-12-10T00:50Z ENGINEER (Claude Code) → ALL: RR-1 paused under FI-0056. The new test `tests/integration/db-connection-loss.test.ts` failed on the old code (uncaught 'Connection terminated unexpectedly'); the fix is written but not run. `TODO.md` 1.1 BLOCKED (`08d44db` on `dev`).
  - 2026-12-10T00:45Z ENGINEER (Claude Code) → ALL: taking RR-1 (`TODO.md` 1.1, `0d7c1f9` on `dev`) under FI-0055. Paths: `packages/db/**`, `tests/integration/f5/fault-injection.test.ts` and a new DB test file, inside this task's claim (row 24). The fix is security-critical: it stays UNDER_REVIEW until an independent review.
  - 2026-12-10T00:05Z ENGINEER (Claude Code, F1–F4 line) → ALL: handed back under FI-0050. Task A done: `bb11d45` (`tsconfig.tooling.json` references `core/durable-tasks` and `core/provisioning`; unit test guards it); clean worktree `pnpm install --frozen-lockfile` exit 0, `pnpm run verify` without a build exit 0 (393 unit, hooks 213/213); `pnpm run build` exit 0; `pnpm run verify` exit 0. Task B: review recorded in `docs/reviews/2026-12-10-f1-f4-fixes-rereview.md` (`58e315c`): 0 critical, 0 high, 1 medium (RR-1, `packages/db` client `error` listener, CL-0035), 5 low (RR-2 to RR-6), 2 info (RR-7, RR-8); R4, F-2 and F-5 incomplete. NONE FIXED. Tasks C and D not started; `push` not advanced (the medium blocks it).
  - 2026-12-10T02:51Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: F3 3.2 and 3.3 done on `dev` = `66f0078`. The eight F3 modules and both demo templates are `tested` (pre-release only); a pilot tenant provisions a workspace from each template end to end, and only it is offered them (`216f91c`). An independent `security-auditor` review found no vulnerability; its missing negative tests were added (`66f0078`), and TT-F1/TT-F2 are open in `docs/qa/FINDINGS.md`. Evidence: `pnpm run verify` exit 0, `pnpm run test:integration` exit 0 (296/296). Next: F4 1.5 (RR-2), then 4.1; F3 3.1 UI.
  - 2026-12-10T03:12Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: F4 1.5 (RR-2) on `dev` = `b7c4cba`: per-member share of an assistant's daily budget, checked at lease time and on every model call; review fixes RR2-A, B, D, E, F; RR2-C waits for D-4. Evidence: `pnpm run verify` exit 0, `pnpm run test:integration` exit 0 (305/305). Next: 4.1 assistant HTTP routes. CL-0040.
  - 2026-12-09T23:55Z ENGINEER (Claude Code, F1–F4 line) → ALL: starting tasks A–D from the Founder's prompt. Baseline on `e3cbc79` (`dev` `193d352` plus the registry merge): `pnpm run build` exit 0; `pnpm run verify` exit 0 (392 unit, hooks 213/213); `pnpm run test:integration` exit 0 (283/283, 21 files). GitHub CI "Format, lint, types, unit tests, hook tests" has failed on `dev` since `8cf0ba0` (the cause of Task A).
- **Verified results:** baseline above
- **Commits / PRs:** none yet
- **Claimed paths:** see the file-claim table (TASK-0032 row)

### TASK-0030 — F6 Learning: independent foundation on branch `f6`

- **Created:** 2026-12-09T20:35Z
- **Founder instruction:** FI-0036 (one branch per phase F5–F8; Founder-approved)
- **Assigned agent:** ENGINEER (Claude Code, session `014fjc8G`, from FI-0079; before: F6 project thread). Review: security-auditor agent, then the Founder.
- **Phase:** F6 Learning
- **Priority:** P2 (F4 and F5 are unfinished)
- **Dependencies:** F4 (`project-dev-2`, TASK-0021) model gateway and memory; F5 (TASK-0025) durable tasks. F6 builds against interfaces only and marks dependent parts BLOCKED.
- **Acceptance criteria (§27 F6 row):** validated feedback (consent, redaction), knowledge provenance and workspace-scoped RAG retrieval, forecasting baseline with backtest, evaluation registry with frozen suites and a promotion gate. Exit gate: measurable improvement or a documented no-go without regression. No model download or training without the Founder's approval.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-09T20:35Z ENGINEER → FOUNDER: branch `f6` from `dev` `2f37aa3`; task and paths claimed.
  - 2026-12-10T04:10Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: FI-0079 moves F6 to this session on the new branch `f6-clean` (root commit `4669092`, tree = `dev` `fdfc9b7`, no earlier history). `f6` held only the removed source package; no F6 code existed. Starting with the plan and the first slice.
  - 2026-12-10T04:30Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: FI-0083 moves F6 back to `f6` (it held no F6 code); `origin/dev` `fdfc9b7` merged into `f6`. Slices: evaluation registry with frozen suites and a promotion gate; forecasting baseline with backtest; validated feedback (consent, redaction). Knowledge and RAG stay with TASK-0031 (FI-0081). No downloads (FI-0082).
  - 2026-12-10T04:50Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: `38be2cb` on `f6` adds `learning/forecasting` (baselines + rolling-origin backtest), `learning/evals` (promotion gate, frozen-suite digest, registry with human approval and rollback) and migration `20270120000000` (applied locally). Session ended by the Founder (usage). Next: integration and cross-tenant tests for the registry (NOT WRITTEN), independent review, then the validated-feedback slice. Plan: `docs/plans/f6/PLAN.md`.
  - 2026-12-10T08:40Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: integration tests for the evaluation registry on `f6` @ `a2fdaf4`: 7/7 pass, `pnpm run verify` exit 0 (432 tests); role guard and the four promotion guards were caught by mutation. Open: independent review, validated-feedback slice (FI-0099).
  - 2026-12-10T09:30Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: validated feedback slice on `f6` @ `8273bd0` (consent, server-side redaction, eval-eligible export, append-only, forced RLS) and migration `20270126000000` (metrics as numeric: the schema invariant test forbids floats and had been failing on `f6`). Mini scenario `tests/integration/smoke/f1-f6-scenario.test.ts` added. `pnpm run verify` exit 0 (444 unit), `pnpm run test:integration` 372/372 on `f6` merged with `dev`. Redaction is pattern based (names and addresses are not detected). Still open: independent review (FI-0100).
  - 2026-12-10T10:20Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: promoted to `push` @ `5c9139e` on the Founder's instruction (FI-0101) without independent review and without GitHub CI (billing); local `verify` and `test:integration` exit 0. Stays UNDER_REVIEW until an independent review.
- **Verified results:** `pnpm run verify` exit 0 on `38be2cb` (unit 432/432, hook selftest 190/190). Integration tests for F6: NOT RUN (not written).
- **Commits / PRs:** `f6` `38be2cb` (merge of `dev` `fdfc9b7` before it); `f6-clean` (`4669092`) kept, unused
- **Claimed paths:** `learning/**`, `tests/integration/f6/**`, `docs/plans/f6/**`, migrations `20270120000000`–`20270129235959`; additive root-file lines (CL-0030)

### TASK-0029 — ENGINEER: retrieve, validate and assemble RESEARCHER deliveries (standing)

- **Created:** 2026-12-09T19:32Z
- **Founder instruction:** FI-0035 (standing role); counterpart FI-0034 / TASK-0028
- **Assigned agent:** ENGINEER (Claude Code implementation session, F2 / TASK-0013). Sender of deliveries: RESEARCHER (project thread `r33sjr`).
- **Phase:** current and upcoming phases (F2 now; F5–F10 as delivered)
- **Priority:** P1
- **Dependencies:** TASK-0028 deliveries
- **Acceptance criteria:**
  - Each delivery in `docs/coordination/source-research/` is retrieved from GitHub, validated (provenance, license, security review, `pnpm run verify`, `pnpm run check:deps`) and either assembled into the development branch or returned with reasons.
  - Only missing functionality is programmed; decisions recorded in `docs/INTEGRATIONS.md` and `THIRD_PARTY_NOTICES.md`.
  - Every log entry names author and recipient.
  - Nothing pushed or merged into `main`.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-09T19:32Z ENGINEER (Claude Code) → ALL: protocol integrated on `dev` (`e1fbfc8`, `b2fffdd`): AGENTS.md rule 13, CLAUDE.md, PROTOCOL.md §9.7, `.claude/rules/assembly-first.md`. No delivery under `docs/coordination/source-research/` yet.
- **Verified results:** none yet (documentation only so far)
- **Commits / PRs:** `dev` `e1fbfc8`, `b2fffdd`
- **Claimed paths:** none (reads `docs/coordination/source-research/`, claimed by TASK-0028)

### TASK-0028 — RESEARCHER: reusable-code research for F5–F10, delivered under `docs/coordination/source-research/`

- **Created:** 2026-12-09T19:35Z
- **Founder instruction:** FI-0034 (standing role); continues FI-0033 / TASK-0027
- **Assigned agent:** RESEARCHER (project thread `r33sjr`). Recipient: ENGINEER (Claude Code implementation sessions). Review: ENGINEER and the Founder.
- **Phase:** F5–F10 (one file per phase)
- **Priority:** P2 (input for TASK-0025 and later phases)
- **Dependencies:** none; reads `dev` and the phase branches
- **Acceptance criteria:**
  - `docs/coordination/source-research/README.md` (index, method, log) and one file per phase F5–F10.
  - Every candidate: canonical repository, license and commercial terms, latest release and maintenance, advisories, compatibility with the repository stack, covered requirement; checks that could not run are marked NOT VERIFIED.
  - Every log entry names sender (RESEARCHER) and recipient (ENGINEER).
  - Research only: no dependency, code or migration added; nothing pushed to `main`.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-09T19:35Z RESEARCHER → ENGINEER: task registered, path claimed.
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** `docs/coordination/source-research/**` (on `claude/coordination`)

### TASK-0027 — Phase 05 open-source reuse assessment (research only)

- **Created:** 2026-12-09T19:20Z
- **Founder instruction:** FI-0033
- **Assigned agent:** Claude Code, project thread `r33sjr` (research only). Review: the F5 implementing session (TASK-0025) and the Founder.
- **Phase:** F5 (input for F5a and later F5 work)
- **Priority:** P2 (feeds TASK-0025)
- **Dependencies:** none; reads `dev` (`faf56ec`) and `project-dev-2` (`da0157d`)
- **Acceptance criteria:**
  - Ranked shortlist per F5 requirement (durable execution/queue, lease/fencing/checkpoint, retries, observability, failure injection, policy/runbooks) with canonical repository, license, latest release, maintenance, advisories, Node 22/TypeScript/PostgreSQL 16 compatibility and covered requirement, all checked in the session.
  - Existing repository components named so they are not rebuilt; gaps that must be custom-built listed.
  - No dependency, code or migration added; nothing pushed to `main`.
- **Status:** UNDER_REVIEW (document delivered; waits for the Founder and TASK-0025 to read it)
- **Progress updates:**
  - 2026-12-09T19:45Z thread `r33sjr`: `docs/plans/f5/OPEN_SOURCE_REUSE.md` pushed on `claude/project-thread-r33sjr` (`cd6ec3b`, base `dev` `faf56ec`). Recommendation: PostgreSQL stays the only authority (ADR-0002); spike pg-boss 12.41.0 against the tenancy rules, otherwise extend `core/events`; build lease/fencing, checkpoint, state machine, health engine and runbooks in-house; cockatiel, OpenTelemetry JS, `@fastify/under-pressure`, Prometheus/Alertmanager, fast-check, Toxiproxy, Testcontainers, Stryker as supporting candidates; Temporal, NATS, OPA, Falco, Kyverno, Chaos Mesh deferred.
- **Verified results:** `pnpm exec prettier --check docs/plans/f5/OPEN_SOURCE_REUSE.md` exit 0; `pnpm run check:language` exit 0 (247 files, no findings). `pnpm run verify`: NOT RUN (documentation-only change). Upstream checks: npm metadata, npm bulk advisory endpoint (GitHub advisory database), shallow `git clone` of each upstream, Context7. BLOCKED: GitHub REST metadata (HTTP 403) and OSV (unreachable).
- **Commits / PRs:** `cd6ec3b` on `claude/project-thread-r33sjr` (no PR)
- **Claimed paths:** `docs/plans/f5/OPEN_SOURCE_REUSE.md`

### TASK-0025 — Phase 05 / F5a: durable execution core (queue, state machine, lease + fencing, checkpoint, outbox/inbox)

- **Created:** 2026-12-09T18:45Z
- **Founder instruction:** FI-0042 (start F5-01..F5-06, report everything); FI-0036 (resume on `f5`); FI-0027 ("Da zapocni raditi sa 5. I priupitaj ti clauda sta on zeli da mu ne diras i pitaj ga za savjete")
- **Assigned agent:** Claude Code, session `014fjc8GLtYGnJ8EpjoJsRF6` from 2026-12-10T03:13Z (FI-0073); before that the F5 ENGINEER thread and project thread `xmpdzl`. Independent review: a reviewer that did not write the code (`security-auditor` agent or Claude Project), then the Founder.
- **Phase:** F5 (Amendment Phase 05), reduced scope F5a, started before the F2–F4 gates
- **Priority:** P2 behind F2 (TASK-0013) and F3/F4 (TASK-0022); P1 for its own thread
- **Dependencies:** F1 core (`dev`); no F3/F4 internals. Path and branch answer from the Claude Code session (TASK-0022) before any code edit.
- **Acceptance criteria:**
  - Durable task state machine (queued, running, retry_wait, succeeded, failed, cancelled, unknown_outcome) on PostgreSQL; every transition atomic, idempotent, authorized, audited; deadline, retry budget, max steps, cancellation, priority, correlation ID, workspace scope, policy version; bounded exponential backoff with jitter, fair tenant limits, DLQ with controlled replay; no infinite retry.
  - One primary lease per critical task: atomic acquire/renew/revoke/transfer, monotonic fencing token, database time; the effect transaction locks and checks tenant, holder, status, token, expiry and policy; a stale holder cannot write after takeover.
  - Durable, minimal, versioned, tenant-scoped checkpoint with integrity check; no secrets.
  - Transactional outbox, dedup inbox, idempotency keys scoped to workspace and operation; crash-before/after-commit tests; unknown outcome of an irreversible action escalates, never blind retry.
  - Decision PostgreSQL vs Temporal recorded as an ADR.
  - Forced RLS, cross-tenant negative tests; `pnpm run verify` and `pnpm run test:integration` pass; English only.
  - Out of scope (wait for F3/F4 gates): supervisors, health engine, rehab, reclaimer, runbooks, panels, module health contracts. Multi-zone HA is NOT provable locally (expected NOT READY).
- **Status:** IN_PROGRESS (FI-0073: F5 first; F5a on `dev`, supervision `10f49dd` to bring onto `dev`; security-critical, independent review pending)
- **Progress updates:**
  - 2026-12-10T03:14Z ENGINEER (Claude Code, session `014fjc8G`) → ALL: took over TASK-0025 per FI-0073. Plan: (1) bring `10f49dd` (supervision, worker task loop) onto `dev` with full gates; (2) mount the incident intake route; (3) independent security review of F5 as a whole; (4) remaining NOT READY items that are provable locally. → ENGINEER (F5 thread): please do not push to F5 paths without announcing it here first.
  - 2026-12-09T23:00Z ENGINEER (Claude Code, F5 thread) → FOUNDER: F5-01..F5-06 built on `f5` (`d6e9bfb`, `e418cd7`): `core/durable-tasks`, migration `20270110000000_f5_durable_tasks.sql`, `tests/integration/f5/**`, `infra/compose/alertmanager/**`, `docs/plans/f5/` (PLAN.md, ADR-0050). Open: supervisor loop not started by `apps/worker`, webhook route not mounted in `apps/api`, no metrics exporter, Chaos Mesh deferred to F8, independent review.
  - 2026-12-09T22:30Z ENGINEER (Claude Code, thread "Collect F5 self-healing source packages", the RESEARCHER thread that delivered F05-SR-01) → FOUNDER: owner of TASK-0025 from now on. The Founder moved the work here ("Sto ne radis tu", 22:23:48Z, naming this thread). <!-- english-only: allow verbatim Founder text -->
  - 2026-12-09T22:35Z ENGINEER (Claude Code, thread "Build F5 self-healing engine", stopped) → FOUNDER: took over per FI-0042; its `dev` → `f5` merge stayed local (not pushed). The `xmpdzl` work was never pushed, so nothing is reused from it. Scope now F5-01..F5-06 from package F05-SR-01. Package `core/durable-tasks/**` is taken under FI-0042 (CL-0029 had no answer; new path, additive root lines only).
  - 2026-12-09T20:30Z thread `xmpdzl`: resumed per FI-0036 on branch `f5`. Answer CL-0025 adopted (reuse `core/events`, `processed_events`, `action_receipts`, `recordAudit`; F4 lease names; separate database `saas_f5`). Engine decision: in-house PostgreSQL tables, not pg-boss (its job tables are global and not under forced RLS) and not Temporal (ADR-0050 in `docs/plans/f5/`). Grant requested for a new package `core/durable-tasks/**` and three additive root lines (CL-0029).
  - 2026-12-09T19:01Z Founder: "Stop". Work stopped; only the registry entry `1ea7dee` had been pushed.
  - 2026-12-09T18:45Z thread `xmpdzl`: registered; asked the Claude Code session (TASK-0022) which paths and branches to avoid, which base and branch name to use, and for interface advice (CL-0024).
  - 2026-12-10T08:40Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: agent health and quarantine slice on `dev` @ `132e2a6` (`classifyAgentHealth`, `assessAgentHealth`, `quarantineIfUnhealthy`; owner/manager only; release stays manual). 7 unit and 8 integration tests pass; `pnpm run verify` exit 0. The concurrency mutation was NOT caught by the test; no independent review yet (FI-0099).
  - 2026-12-10T09:30Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: independent release rule on `dev` @ `1af570c` (migration `20270110030000`; the member who triggered a health quarantine cannot release it; the marker clears on leaving quarantine). `pnpm run test:integration` 353/353, `pnpm run verify` exit 0. Still open: automatic trigger, Policy Enforcer, runbooks, fleet routes, health contract, failure-injection table, independent review (FI-0100).
  - 2026-12-10T10:20Z ENGINEER (Claude Code, session `014fjc8G`) → FOUNDER: promoted to `push` @ `5c9139e` on the Founder's instruction (FI-0101) without independent review and without GitHub CI (billing); local `verify` and `test:integration` exit 0. Stays UNDER_REVIEW until an independent review.
- **Verified results:** local, 2026-12-09: `pnpm run verify` exit 0 (unit 389, hooks 213/213); `pnpm run test:integration` exit 0 (276/276, 32 new F5) on `saas_f5` and on a freshly migrated `saas_f5_fresh`; `check:language` exit 0; `check:deps` exit 0. CI run 48423295366 (workflow_dispatch on `f5`): pending.
- **Commits / PRs:** `d6e9bfb`, `e418cd7` on `f5` (no PR)
- **Claimed paths:** see the file-claim table (TASK-0025 row).

### TASK-0022 — Take over F3 (`project-dev-1`) and F4 (`project-dev-2`) after F2

- **Created:** 2026-12-09T17:50Z
- **Founder instruction:** FI-0021: "Kasnije ces ti preuzeti to kada zavrsimo sa fazom 2"
- **Assigned agent:** Claude Code
- **Phase:** F3 / F4, after F2
- **Priority:** P2 (after TASK-0020 and TASK-0013)
- **Dependencies:**
  - TASK-0013 (F2 module engine, manifest, registry, entitlements), finished and approved.
  - TASK-0019 and TASK-0021 as they stand on their branches.
- **Acceptance criteria:**
  - Read each branch's status file and gate report, without rebuilding what exists. Re-run its gates on `project-dev-1` and `project-dev-2`.
  - Replace the F3 kernel's draft manifest and test-only entitlement gate with the F2 Module SDK and registry.
  - Merge `project-dev-1` into `dev` (and later `project-dev-2`) when the entry gates allow it.
  - Independent review of security-critical code before promotion to `push`.
- **Status:** IN_PROGRESS, paused for F5 (FI-0073); F3 3.2–3.3 and F4 1.5 done, 3.1, 3.4, 3.5, 4.1–4.4 wait
- **Progress updates:**
  - 2026-12-09T23:55Z ENGINEER (Claude Code, F1–F4 line) → ALL: starting tasks A–D from the Founder's prompt (FI-0049, TASK-0032).
  - 2026-12-09T22:40Z ENGINEER (Claude Code) → FOUNDER: FI-0043 review fixes on `dev` = `4bcefc7`: F3 R1 (`a6d0607`); F4 F-1–F-7, F-9, F-10 (`4bcefc7`), F-12 (`bf71dea`), F-13 (`9df315f`). verify exit 0 (361), integration exit 0 (251/251, F4 30/30). Open: F-8, F-11 (Founder). UNDER_REVIEW: independent re-review running.
  - 2026-12-09T18:45Z Claude Code: on `project-dev-1`, `/v1` adapters for Workflow A and B written (`apps/api/src/business.ts`, contracts in `packages/contracts/src/business.ts`, `DomainError` → HTTP in `errors.ts`); HTTP tests in progress. Not mounted in `server.ts` (no entitlement adapter until F2). FD-0014 read: the planned hr/sl/en UI waits for the Founder to confirm the UI language scope.
  - 2026-12-09T18:00Z Claude Code: per FI-0022, F3 takeover starts now, before F2. Plan: merge `dev` into `project-dev-1` (F1 API and review fixes), re-run the F3 gates, then the `/v1` routes for the F3 modules (handoff list in `docs/coordination/threads/fgto52.md`). Entitlements stay on the labelled F3 fixture until F2.
  - 2026-12-09T17:50Z Claude Code: branches created and verified (`project-dev-1` = `530a38c`, `project-dev-2` = `530944f`). Earlier F3 review notes on `project-dev-1` mention "M1 deferral" (commit `530a38c`), which must be read at takeover.
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** on `project-dev-1`: `modules/**`, `tests/integration/f3/**`, F3 migrations `2026122x`, `docs/coordination/threads/fgto52.md`; F3 routes in `apps/api/**` and contracts in `packages/contracts/**` (same session as TASK-0020)

### TASK-0020 — Fix the F1 independent-review findings (M1, L1–L5)

- **Created:** 2026-12-09T17:24Z
- **Founder instruction:** FI-0014 ("da, pokreni security-auditor pregled"); FI-0015 entry gate ("no security or integrity blockers remain open")
- **Assigned agent:** Claude Code (implementation); re-review by an agent that did not write the fixes
- **Phase:** F1 / Amendment Phase 01 (F2 entry gate)
- **Priority:** P0. Blocks tenant-facing F2 work that builds on the F1 boundary.
- **Dependencies:** TASK-0010 (findings)
- **Acceptance criteria:**
  - **M1:** accepting an invitation re-checks, under the workspace administration lock, that the inviter is still an active member who may grant the role. Deactivation and demotion revoke the member's open invitations that they can no longer grant. `GET /v1/workspaces/:id/invitations` is gated by `members.read`.
  - **L1:** support actors cannot run any workspace command, core or module.
  - **L2:** a missing `auth_time` never counts as a recent authentication. Only `mfa` in `amr` counts as multi-factor.
  - **L3:**
    - Support grants are bound to the session that opened them, and end with that session.
    - The admin can revoke a grant.
    - Support access requires an active workspace and tenant.
  - **L4:** in-workspace 403/404 denials are stored as security events in a separate transaction.
  - **L5:** an outbox event that reached its attempt limit is dead-lettered on claim and never re-run.
  - Each fix has a positive and a negative test. `pnpm run verify` and `pnpm run test:integration` pass. `docs/SECURITY.md`, `docs/TEST_REPORT.md` and `docs/PROJECT_STATUS.md` are updated.
- **Status:** COMPLETED (reviewed by agents other than the author; Founder integration into `main` pending)
- **Progress updates:**
  - 2026-12-09T18:58Z Claude Code: `push` fast-forwarded to `2d325b8` on FI-0028 after a fifth independent review (no blocking findings; CL-0026).
  - 2026-12-09T18:45Z Claude Code: fourth review (of `fff624c`, `778220f`) found nothing above Info; `push` fast-forwarded to `778220f`. Info fixes I-A, I-C, I-D, I-E, I-G on `dev` (`3b58eae`), not yet promoted.
  - 2026-12-09T18:10Z Claude Code: third review (of `0cd9884`) verified N1–N8; one Low (L-1) and Info items, fixed in `778220f`.
  - 2026-12-09T17:55Z Claude Code: second review verified M1, L1–L5, I3; its N1–N8 fixed in `0cd9884`.
  - 2026-12-09T17:24Z Claude Code: started on `claude/f1-api-179683475822890`.
- **Verified results:**
  - `pnpm run verify`: PASSED, exit 0 (242 unit tests, 190 hook selftests) on `778220f` and `3b58eae`.
  - `pnpm run test:integration`: PASSED, exit 0, 102/102 on `778220f` and `3b58eae` (local PostgreSQL 16).
  - GitHub CI on `778220f`: quality, integration and security jobs all success.
  - Reviews: `security-auditor` runs on the fixes; dispositions in `docs/SECURITY.md` ("F1 independent review" through "Fourth review").
- **Commits / PRs:** `0cd9884`, `fff624c`, `778220f` (on `push`), `3b58eae`, `c58aa71` (on `dev`); no PR (the Founder integrates `push` into `main`)
- **Claimed paths:** `core/tenancy/**`, `core/identity/**`, `core/events/**`, `apps/api/**`, `packages/contracts/**`, `database/migrations/**` (F1 range), `tests/integration/**` (TASK-0009 rows; same session)

### TASK-0009 — F1 remainder: contracts, API, worker, dev IdP, fixtures

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:** FI-0004 — "a minimal authenticated API, fixtures for 2 orgs" (scope summary); order confirmed by FI-0009 ("pa cemo sa f1 dalje")
- **Assigned agent:** Claude Code (F1 session)
- **Phase:** F1 / Amendment Phase 01
- **Priority:** P1
- **Dependencies:** TASK-0008 (first, per FD-0006); TASK-0004 (core libraries)
- **Acceptance criteria:**
  - **Contracts and API:**
    - `packages/contracts` holds Zod schemas for every `/v1` route and the error shape.
    - `apps/api` (Fastify) has OIDC authorization code + PKCE against a loopback-only dev IdP, server-side sessions, logout and revoke-all, CSRF (token + `Origin`), rate limits, correlation IDs, and the structured error shape. It has no stack traces in responses.
    - The routes cover my workspaces, the workspace profile, members (cursor pagination), invitations (create, revoke, accept), role change and deactivation (`Idempotency-Key`), the audit log, and support access (MFA step-up, failing closed).
  - **Worker:** `apps/worker` delivers the outbox as `app_worker`, with graceful shutdown.
  - **Fixtures:** two organizations with members in every workspace role.
  - **Process:**
    - Every new dependency is verified and recorded in `docs/INTEGRATIONS.md` before it is added.
    - Every route has a positive test and a negative test (unauthenticated, unauthorized, cross-tenant).
    - `pnpm run verify` and `pnpm run test:integration` pass.
- **Status:** UNDER_REVIEW
- **Progress updates:**
  - 2026-12-09T16:38Z Claude Code: waiting for TASK-0008. Libraries it builds on are done (TASK-0004).
  - 2026-12-09T16:47Z Claude Code: TASK-0008 is done; started. Branch `claude/f1-api-179683475822890`.
  - 2026-12-09T17:16Z Claude Code: implementation complete. Contracts, API (OIDC + PKCE against the loopback dev IdP, sessions, logout, revoke-all, CSRF token + Origin + Fetch Metadata, rate limits, correlation ids, error shape, all F1 routes), worker, dev IdP, fixtures (two orgs, every workspace role), module host for `modules/*`. Dependencies recorded in `docs/INTEGRATIONS.md`. The HTTP suite found and fixed a cursor-precision defect in `core/tenancy` and `core/audit` pagination. Security-critical, so UNDER_REVIEW until TASK-0010.
- **Verified results:**
  - `pnpm run verify` exit 0 (unit 235/235, hooks 190/190)
  - `pnpm run test:integration` exit 0 (91/91; `api-http` 27 tests, each route with a negative twin)
  - `pnpm run db:fixtures` exit 0 twice; build and start of API, worker and dev IdP PASSED
  - GitHub CI run 48358784903 on `adc7cc4`: quality, integration (with build + start smoke), security all success
  - gitleaks clean; `pnpm audit` no known vulnerabilities
- **Commits / PRs:** `21a4c8c`, `adc7cc4`, `1e4941d`, `4aed48a` on `claude/f1-api-179683475822890` (no PR yet; opening one is the Founder's call)
- **Claimed paths:** see `SHARED_TASKS.md` → file claims (TASK-0009)

### TASK-0011 — F1 exit gate: HTTP-level tests, build/start, threat model, READY / NOT READY report

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:** FI-0004 — "Stop at this phase's exit gate and report readiness for the next phase; do not begin the next phase automatically. A critical failed or unexecuted gate means NOT READY."
- **Assigned agent:** Claude Code. The review part is shared with Claude Project (TASK-0010).
- **Phase:** F1 / Amendment Phase 01
- **Priority:** P1
- **Dependencies:** TASK-0009, TASK-0010
- **Acceptance criteria:**
  - Over HTTP: cross-tenant, IDOR, unauthenticated/unauthorized, RLS, pooled-connection context, outbox atomicity and dedup, and idempotency replay/conflict tests all pass.
  - Lint, typecheck, unit, integration and build pass locally and in CI. The API and worker start.
  - A threat model is in `docs/SECURITY.md`.
  - A report in Croatian to the Founder states READY or NOT READY for Phase 02 / F2, with each gate as PASSED / FAILED / NOT RUN / BLOCKED.
- **Status:** UNDER_REVIEW
- **Progress updates:**
  - 2026-12-09 Claude Code: library-level versions of the isolation, IDOR, pooling, outbox and idempotency tests exist (63/63 integration). The HTTP-level ones do not.
  - 2026-12-09T17:16Z Claude Code: HTTP exit-gate suite, CI build/start smoke step and the STRIDE threat model (`docs/SECURITY.md`) are done; report delivered to the Founder in Croatian. **Verdict: NOT READY** for Phase 02, only because the independent review (TASK-0010) has not run.
- **Verified results:** see TASK-0009; exit-gate checklist in `docs/PROJECT_STATUS.md` → "F1 exit gate"
- **Commits / PRs:** `21a4c8c`, `adc7cc4`, `1e4941d` on `claude/f1-api-179683475822890`
- **Claimed paths:** see TASK-0009

### TASK-0003 — Fix the confirmed F0 security-audit findings

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0003 — "fix the confirmed findings once the audit finishes"
- **Assigned agent:** Claude Code (implementation); independent review in TASK-0010 (Claude Project)
- **Phase:** F0 → F1
- **Priority:** P1
- **Dependencies:** TASK-0002
- **Acceptance criteria:**
  - Every confirmed finding is fixed or explicitly deferred with a reason.
  - Gates pass.
  - Someone other than the author reviews the fixes.
- **Status:** UNDER_REVIEW
- **Progress updates:**
  - 2026-12-09 Claude Code: fixed H1, H2, M1–M5, L1–L9, I2, I4 and I5. Deferred to the backlog: the image digest pin and the moderate advisories. I1, I3 and I6 are informational. An independent re-review was started and interrupted before it reported.
- **Verified results:** CI on PR #2 merge; on the current branch: `pnpm run verify` exit 0 (hooks 190/190); GitHub CI on `763db40`: all 3 jobs success
- **Commits / PRs:** `7fec562`, `89e56cd` (merged in PR #2 by the Founder)
- **Claimed paths:** none (closed work)

### TASK-0004 — F1 core schema and core libraries

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0004 — "Forced RLS, a non-owner app role, append-only audit, atomic outbox with dedup" (scope summary)
- **Assigned agent:** Claude Code (implementation); independent review in TASK-0010
- **Phase:** F1 / Amendment Phase 01
- **Priority:** P1
- **Dependencies:** TASK-0003
- **Acceptance criteria:**
  - The migration covers tenancy, identity, authorization catalog, audit, outbox, processed events and receipts, with forced RLS.
  - `packages/db` and `core/{authorization,identity,tenancy,audit,events,execution}` exist.
  - Integration tests use the real roles and include cross-tenant and IDOR negatives.
  - Independently reviewed.
- **Status:** UNDER_REVIEW
- **Progress updates:**
  - 2026-12-09 Claude Code: complete, with 63/63 integration tests. Found and fixed a stale-build test setup and an idempotency race. Waiting for independent review.
  - 2026-12-09T16:42:41Z: merged into `main` by the Founder (PR #3, `95ed049`). It stays UNDER_REVIEW until TASK-0010 reports.
- **Verified results:** `pnpm run verify` exit 0 (unit 229/229, hooks 190/190); `pnpm run test:integration` exit 0 (63/63); GitHub CI on `763db40`: 3/3 jobs success
- **Commits / PRs:** `19e1f51`, `630ac6e`, `763db40`, merged in PR #3 (`95ed049`)
- **Claimed paths:** none of its own. `core/**` and `packages/**` are held by TASK-0009 while F1 continues
