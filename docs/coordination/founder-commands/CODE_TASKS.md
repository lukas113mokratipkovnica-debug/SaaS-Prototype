# Claude Code tasks

Open tasks assigned to Claude Code: implementation, integration, testing, optimization. Rules and template: `README.md`. Closed tasks are in `COMPLETED_TASKS.md`; blocked ones in `BLOCKED_TASKS.md`.

---

### TASK-0025 — Phase 05 / F5a: durable execution core (queue, state machine, lease + fencing, checkpoint, outbox/inbox)

- **Created:** 2026-12-09T18:45Z
- **Founder instruction:** FI-0027 ("Da zapocni raditi sa 5. I priupitaj ti clauda sta on zeli da mu ne diras i pitaj ga za savjete")
- **Assigned agent:** Claude Code, project thread `xmpdzl` (Founder-approved parallel session, like FD-0010). Independent review: a reviewer that did not write the code (`security-auditor` agent or Claude Project), then the Founder.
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
- **Status:** IN_PROGRESS (registration and coordination; code waits for the Claude Code session's path answer)
- **Progress updates:**
  - 2026-12-09T18:45Z thread `xmpdzl`: registered; asked the Claude Code session (TASK-0022) which paths and branches to avoid, which base and branch name to use, and for interface advice (CL-0024).
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** none yet. Proposed (pending the Claude Code session): a new top-level package for the execution core, migrations `20270109000000`–`20270118235959`, ADRs `ADR-0050`–`ADR-0059`, `tests/integration/f5/**`, `docs/coordination/threads/xmpdzl.md`.

### TASK-0024 — English-only application: delete Croatian and Slovenian (Amendment V2.2)

- **Created:** 2026-12-09T18:23Z
- **Founder instruction:** FI-0023 / FD-0014 ("HRVATSKI I SLOVENSKI SE BRISE"), clarified by FI-0025 ("Mislio sam na jezik u aplikaciji. English only"); made permanent and extended by FI-0026 / FD-0015 (English-Only Amendment V2.2)
- **Assigned agent:** Claude Code
- **Phase:** cross-phase (F1 rules now; F3 and F4 branches)
- **Priority:** P0 (CRITICAL per FD-0014, FD-0015)
- **Dependencies:** none
- **Acceptance criteria:**
  - `AGENTS.md` rule 8, `CLAUDE.md`, `.claude/rules/` and the specifications index say English is the only application language; no hr/sl localization requirement remains in rules, agents, skills or docs. Historical specification passages are marked superseded, not edited.
  - `en` is the only supported locale in the contracts and in every implementation on `dev`, `project-dev-1` and `project-dev-2` (F4 model registry language lists, eval wording, assistant locale).
  - An automated check covers source, configuration, assistant configuration and supported locales.
  - Existing business data is preserved (no row deleted or translated).
  - Reports to the Founder stay in Croatian (FI-0025).
  - `pnpm run verify` passes on each branch touched; integration tests pass where the database changes.
- **Status:** COMPLETED (2026-12-09T19:05Z). Like every change on `dev`, it reaches `push` only after green CI and an independent look (PROTOCOL §2a).
- **Progress updates:**
  - 2026-12-09T19:05Z Claude Code: `project-dev-2` done at `da0157d` (after merging `project-dev-1` at `bf3b5ed`): assistant languages `['en']`, model registry English only, system prompt always answers in English, new tasks and knowledge documents accept only `en` (default `en`), tasks stored with another locale still run, migration `20270108230000_f4_english_only_locale.sql` (trigger on insert or locale change, so stored documents keep their locale and can still be approved or retired; no row deleted or translated). `PROJECT_STATUS.md` and `HANDOFF.md` updated on `dev` at `bc3f6f2`.
  - 2026-12-09T18:36Z Claude Code: `dev` done at `1ea77aa` (amendment kept verbatim, superseded passages listed as I-14, ADR-0019, `.claude/rules/english-only.md`, `SUPPORTED_LOCALES = ['en']`, `Content-Language: en`, `pnpm run check:language` and a unit test that scans every tracked file). `project-dev-1` merged `dev` at `8fba2f5` (scan clean). Next: F4 on `project-dev-2`, under the narrow claim in `SHARED_TASKS.md` (CL-0023).
  - 2026-12-09T18:36Z Claude Code: `AGENTS.md` rule 8, `.claude/rules`, `frontend-engineer` agent, ADR-0010, INTEGRATIONS and BACKLOG worded English-only at `13f0e2c`.
- **Verified results:**
  - `dev` `1ea77aa`: `pnpm run verify` exit 0 (246 unit tests, 213/213 hook selftest); `pnpm run test:integration` exit 0 (102/102); `node scripts/check-english-only.mjs` exit 0 ("176 files, no findings"); `sha256sum -c SHA256SUMS` OK for all specification files.
  - `project-dev-1` `8fba2f5`: `pnpm run verify` exit 0 (264 unit tests); `pnpm run test:integration` exit 0 (173/173); `check-english-only` exit 0 ("236 files, no findings").
  - `project-dev-2` `da0157d`: `pnpm run verify` exit 0 (312 unit tests, 213/213 hooks); `pnpm run test:integration` exit 0 (13 files, 196/196) in a separate local database `saas_f4`, incl. three new language tests (verbose run: 3 passed); `check-english-only` exit 0 ("268 files, no findings").
  - `dev` `bc3f6f2` (status docs): `pnpm run verify` exit 0 (246 unit tests); `check-english-only` exit 0.
  - Not run: GitHub CI on these commits; browser E2E (no UI exists).
- **Commits / PRs:** `13f0e2c`, `1ea77aa`, `bc3f6f2` on `dev`; `8fba2f5` on `project-dev-1`; `bf3b5ed`, `da0157d` on `project-dev-2` (no PR)
- **Claimed paths:** `AGENTS.md`, `CLAUDE.md`, `.claude/rules/**`, `.claude/agents/**`, `.claude/skills/**` (language lines only), `docs/specifications/README.md`, `docs/specifications/SHA256SUMS`, `docs/specifications/SaaS_Prototype_English_Only_Amendment_V2_2.txt`, `scripts/check-english-only.mjs`, `scripts/lib/english-only.*`, `tests/unit/english-only.test.ts`, docs that mention hr/sl; on `project-dev-2` only the language lines listed in `SHARED_TASKS.md`

### TASK-0023 — Task-effort router (max for demanding prompts, medium for simple ones)

- **Created:** 2026-12-09T18:19Z
- **Founder instruction:** FI-0024
- **Assigned agent:** Claude Code
- **Phase:** tooling (Claude Code configuration)
- **Priority:** P2
- **Dependencies:** none
- **Acceptance criteria:**
  - A UserPromptSubmit hook rates each prompt and, when the session effort does not fit, has Claude load an effort skill (`effort-medium` / `effort-max`) whose `effort` frontmatter sets the level for the turn. Hooks cannot set effort directly (Claude Code docs, model-config, hooks and skills pages).
  - Never blocks a prompt; per-prompt overrides `#max` / `#medium`; off switch `TASK_EFFORT_ROUTER=off`.
  - Selftest cases for the classifier and the hook protocol; `pnpm run verify` passes.
- **Status:** COMPLETED
- **Progress updates:**
  - 2026-12-09T18:23Z Claude Code: built and pushed. Not yet observed end to end in a fresh session (project hooks load at session start).
- **Verified results:** `pnpm run verify` PASSED, exit 0 (242 unit tests, hook selftest 213/213, 23 new effort cases).
- **Commits / PRs:** `a671519` on `dev`
- **Claimed paths:** `.claude/hooks/effort-router.mjs`, `.claude/hooks/lib/effort.mjs`, `.claude/skills/effort-*`, `.claude/settings.json` (hooks block), `CLAUDE.md` (one section)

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
- **Status:** IN_PROGRESS (F3 part, brought forward by FI-0022; F4 part still waits for F2)
- **Progress updates:**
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
