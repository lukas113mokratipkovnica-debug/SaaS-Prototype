# Completed and cancelled tasks

Closed tasks, newest first, with their verified results. Rules and template: `README.md`. "Completed" means the agent finished and verified the work. The Founder approves it only by merging it into `main`.

---

### TASK-0033 — Repository and tooling inventory

- **Created:** 2026-12-10T00:12:19Z
- **Founder instruction:** FI-0052 — "Before any other work, take a full inventory of the repository and of the tooling it sets up."
- **Assigned agent:** Claude Code (ENGINEER)
- **Phase:** cross-phase (coordination)
- **Priority:** P0 (blocking: the Founder waits for it before any fix)
- **Dependencies:** none
- **Acceptance criteria:** `docs/coordination/REPOSITORY_INVENTORY.md` on `dev` with branches, instruction layer, tooling check, gates, code map, findings with file:line and severity, coordination state and next steps; no code changes; progress line on `claude/coordination`; Croatian report to the Founder.
- **Status:** COMPLETED (2026-12-10T00:30Z). Documentation only, not security-critical. The findings are not fixed; the Founder decides what comes first.
- **Progress updates:**
  - 2026-12-10T00:30Z ENGINEER (Claude Code) → ALL: repository inventory written, `6779a24`, gates on `c98c573`: install 0; selftest 0 (213/213); test:hooks 0; build 0; verify 0 (393 unit); check:deps 0; check:language 0; db:migrate 0 (15 applied); test:integration 0 (283/283); audit 0.
- **Verified results:** the gates above (commands and exit codes in the commit body of `6779a24`); `pnpm run verify` exit 0 again with the inventory file added; CI on `58e315c` green.
- **Commits / PRs:** `6779a24` on `dev`
- **Claimed paths:** `docs/coordination/REPOSITORY_INVENTORY.md` (claim ends with this task)

### TASK-0026 — Assembly-first development and selective code integration (Amendment V2.3)

- **Created:** 2026-12-09T19:16Z
- **Founder instruction:** FI-0030, FI-0031, FI-0032 (FD-0016, FD-0017)
- **Assigned agent:** Claude Code
- **Phase:** cross-phase (rules now; applied in F2 onward)
- **Priority:** P0 (permanent policy)
- **Dependencies:** none
- **Acceptance criteria:**
  - CLAUDE.md, AGENTS.md, `.claude/rules/`, project agents and the relevant skills carry the policy; the specification index lists both texts.
  - An automated check enforces pinned and recorded dependencies; copied code has a provenance record.
  - The current phase (F2) has a reuse assessment.
  - `pnpm run verify` passes; changes pushed to `dev`; nothing pushed or merged into `main`.
- **Status:** COMPLETED (2026-12-09T19:16Z)
- **Progress updates:**
  - 2026-12-09T19:16Z Claude Code: `dev` `faf56ec`: ADR-0021, `.claude/rules/assembly-first.md`, AGENTS.md rule 7, CLAUDE.md, nine agents, three skills, `pnpm run check:deps` with `tests/unit/dependency-registry.test.ts`, 21 unrecorded development dependencies recorded in `docs/INTEGRATIONS.md`, `THIRD_PARTY_NOTICES.md`, F2 reuse assessment in `docs/plans/f2/PLAN.md`.
- **Verified results:** `pnpm run verify` exit 0 (13 test files, 269 unit tests; hook selftest 213/213); `pnpm run check:deps` exit 0 ("24 manifests, 29 direct dependencies, all pinned and recorded"); `pnpm run check:language` exit 0. GitHub CI on `faf56ec`: not checked at the time of recording.
- **Claimed paths:** none open (work finished).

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

### TASK-0008 — Founder Command & Task Management Protocol

- **Created:** 2026-12-09T16:38:38Z
- **Founder instruction:** FI-0008 (verbatim in `README.md`); order set by FI-0009 ("Prvo napravi permanent founder command i task manager protocol …")
- **Assigned agent:** Claude Code (F1 session)
- **Phase:** cross-phase (process); done before the rest of F1, per FD-0006
- **Priority:** P0
- **Dependencies:** TASK-0007 (Synchronization Protocol)
- **Acceptance criteria:**
  - The eight registry files plus `README.md` exist under `docs/coordination/founder-commands/` on the coordination branch `claude/coordination`.
  - Every existing Founder instruction is in `FOUNDER_INBOX.md`, verbatim or as a marked verbatim excerpt.
  - All open work is registered with all twelve fields.
  - The file-claim table is in place.
  - The protocol is integrated into `CLAUDE.md`, `AGENTS.md` and `docs/coordination/PROTOCOL.md` on the development branch, with existing instructions preserved, and recorded as an ADR.
  - Pushed. Nothing goes to `main`.
- **Status:** COMPLETED
- **Progress updates:**
  - 2026-12-09T16:38Z Claude Code: synchronized (fetch; `main` = `9895897`; PR #3 open with CI green on `763db40`). Created `claude/coordination` from `main` and wrote the registry.
  - 2026-12-09T16:44Z Claude Code: integrated into `CLAUDE.md`, `AGENTS.md` (rule 12) and `docs/coordination/PROTOCOL.md` §9, with existing instructions preserved. ADR-0018 recorded, and the protocol preserved verbatim with a checksum.
  - 2026-12-09T16:44:47Z: the Founder merged the registry into `main` (PR #4).
  - 2026-12-09T16:47Z Claude Code: re-created `claude/coordination` from `main` after its deletion (CL-0009).
- **Verified results:** `pnpm run verify` exit 0 (unit 229/229, hooks 190/190); `sha256sum -c SHA256SUMS` 7/7 OK; `gitleaks dir . --redact --exit-code 1` no leaks; each task ID in exactly one file (checked with `grep`)
- **Commits / PRs:** `bbdb9fd` (registry, merged in PR #4 → `e673b3f`); `179eaae` (protocol integration) and `758d745` (status) on `claude/f1-api-179683475822890`; earlier identical copy `d445bbf`
- **Claimed paths:** released

### TASK-0007 — Project Synchronization Protocol

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0007 — "Integrate the attached Project Synchronization Protocol into CLAUDE.md, AGENTS.md and docs/coordination/PROTOCOL.md. Make GitHub the single source of truth between Claude Project and Claude Code. …"
- **Assigned agent:** Claude Code (F1 session)
- **Phase:** cross-phase (process)
- **Priority:** P0
- **Dependencies:** none
- **Acceptance criteria:**
  - The protocol is preserved verbatim with a checksum.
  - `docs/coordination/PROTOCOL.md` exists.
  - `AGENTS.md` rule 11 and the `CLAUDE.md` section are in place, with existing instructions preserved.
  - ADR-0017 is recorded.
  - Status docs are updated and pushed to the development branch, not to `main`.
- **Status:** COMPLETED. Merged into `main` by the Founder (PR #3, 2026-12-09T16:42:41Z).
- **Progress updates:**
  - 2026-12-09 Claude Code: integrated. It also moved the F1 work onto the new `main` and renumbered the F1 ADRs to 0013–0016.
- **Verified results:** `pnpm run verify` exit 0; `pnpm run test:integration` exit 0 (39/39 at that commit); `sha256sum -c SHA256SUMS` 6/6 OK
- **Commits / PRs:** `155c142`, merged in PR #3 (`95ed049`)
- **Claimed paths:** released

### TASK-0006 — Git identity and branch governance

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0006
- **Assigned agent:** a Claude session on `claude/project-thread-d5tggk`
- **Phase:** cross-phase
- **Priority:** P0
- **Dependencies:** none
- **Acceptance criteria:**
  - Recorded as ADR-0012.
  - Agents work only on development branches.
- **Status:** COMPLETED
- **Progress updates:**
  - 2026-12-09: merged into `main` by the Founder (PR #1, 2026-12-09T15:59:22Z).
  - `main` became the default branch, as checked on 2026-12-09.
- **Verified results:** PR #1 merged; `default_branch: main`
- **Commits / PRs:** `da5444b`, PR #1
- **Claimed paths:** released

### TASK-0005 — Integrate Architecture Amendment V2.1

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0005
- **Assigned agent:** a Claude session on `claude/project-thread-d5tggk`
- **Phase:** cross-phase; it shapes F2 and F3
- **Priority:** P0
- **Dependencies:** none
- **Acceptance criteria:**
  - ADR-0011 is recorded.
  - The catalog is open-ended, with the seed entries `proposed`.
  - Phase mapping: Phase 01 = F0 + F1, Phase 02 = F2.
- **Status:** COMPLETED
- **Progress updates:** 2026-12-09: merged into `main` by the Founder (PR #1)
- **Verified results:** recorded in that PR's `docs/TEST_REPORT.md` section: `pnpm run verify` PASSED, spec checksums 5/5 OK
- **Commits / PRs:** `da5444b`, PR #1
- **Claimed paths:** released

### TASK-0002 — Security audit of the F0 configuration

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0002 — "run the security-auditor review on the F0 config"
- **Assigned agent:** Claude Code, via the read-only `security-auditor` agent
- **Phase:** F0
- **Priority:** P0
- **Dependencies:** TASK-0001
- **Acceptance criteria:** findings are traced with severity.
- **Status:** COMPLETED
- **Progress updates:**
  - 2026-12-09: the audit reported findings H1–H2, M1–M5, L1–L9 and I1–I6. Fixes are TASK-0003.
  - The full report was kept in the session scratchpad, not in the repository. Its findings are referenced in the fix commits.
- **Verified results:** the audit report (session-local); the fix commits name each finding
- **Commits / PRs:** fixes in `7fec562`, `89e56cd`
- **Claimed paths:** released

### TASK-0001 — F0 bootstrap: engineering foundation

- **Created:** 2026-12-09, time not recorded
- **Founder instruction:** FI-0001
- **Assigned agent:** Claude Code
- **Phase:** F0
- **Priority:** P0
- **Dependencies:** none
- **Acceptance criteria:**
  - Toolchain, Claude Code configuration, database role/RLS foundation, CI, research registry and docs are in place.
  - No production readiness is claimed.
- **Status:** COMPLETED. BL-F0-01 and BL-F0-02 are split out as TASK-0012.
- **Progress updates:** 2026-12-09: merged into `main` (PR #2 included the F0 hardening)
- **Verified results:** GitHub CI run 48325517501: all 3 jobs success (`docs/TEST_REPORT.md`)
- **Commits / PRs:** `main` up to `9895897`; PR #2
- **Claimed paths:** released
