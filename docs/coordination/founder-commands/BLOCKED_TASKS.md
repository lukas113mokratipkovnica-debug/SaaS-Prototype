# Blocked tasks

Tasks in status BLOCKED, each with what unblocks it and who owns that. Rules and template: `README.md`.

---

### TASK-0018 — Delete the superseded remote branches

- **Created:** 2026-12-09T16:50Z
- **Founder instruction:** FI-0010 — "da, obriši ih i nastavi s F1"
- **Assigned agent:** Founder. The Claude Code guard hook refuses remote branch deletion, by design.
- **Phase:** cross-phase (housekeeping)
- **Priority:** P3
- **Dependencies:** FD-0009
- **Acceptance criteria:** `claude/f1-core-17968332289400` and `claude/model-opus-70bb9x` no longer exist on GitHub.
- **Status:** BLOCKED
- **Progress updates:**
  - 2026-12-09T16:50Z Claude Code: verified that the content of both branches is in `main` (FD-0009). `git push origin --delete …` was denied by `.claude/hooks/guard-bash.mjs` (rule `git-push-delete`).
  - The hook cannot see approval given in chat. Claude Code does not bypass it through another route, such as the GitHub API, because it is a security control.
- **Unblocks with:** the Founder deletes both branches on GitHub (Branches page, trash icon)
- **Verified results:** `git cherry -v origin/main origin/claude/model-opus-70bb9x`; `git cherry -v origin/claude/f1-api-179683475822890 origin/claude/f1-core-17968332289400`
- **Commits / PRs:** none
- **Claimed paths:** none

### TASK-0014 — Coordinate the parallel Phase 03 session with F1/F2

- **Created:** 2026-12-09T16:38:38Z
- **Founder instruction:** none received directly by this session. Session `fgto52` reported that the Founder asked it to build Phase 03 in parallel (CL-0003, unverified).
- **Assigned agent:** Founder (decision); then Claude Code and the Phase 03 session (coordination)
- **Phase:** F1 / F2 / F3
- **Priority:** P1. Parallel edits to shared paths cause conflicts.
- **Dependencies:** FD-0001 (ADR-0011 orders Phase 01 → Phase 02 engine + SDK → Phase 03 modules, built on the Module SDK)
- **Acceptance criteria:**
  - The Founder confirms in this repository, an issue or a session whether Phase 03 work runs in parallel now.
  - If it does, the confirmation says on which base and with which path claims (`SHARED_TASKS.md`).
  - The Phase 03 session has the interface and convention answers it asked for.
- **Status:** BLOCKED
- **Progress updates:**
  - 2026-12-09T16:37Z Claude Code: replying to the session failed with "the requested resource was not found" (CL-0004). The same answers are recorded in CL-0004 and in the file-claim table, so that session can read them here.
- **Unblocks with:** a Founder decision (FD-…); a working channel to the Phase 03 session, or that session reading this registry
- **Verified results:** none
- **Commits / PRs:** none. The branch `claude/project-thread-fgto52` was not on the remote at 2026-12-09T16:38Z.
- **Claimed paths:** none

### TASK-0015 — Real MFA for privileged routes

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:** FI-0004 — MFA step-up, "or mark real MFA BLOCKED and restrict privileged routes" (scope summary)
- **Assigned agent:** Founder (choose the identity provider, OD-3); then Claude Code (integration)
- **Phase:** F1 → before the first external user
- **Priority:** P2. F1 meets the directive by failing closed (ADR-0014).
- **Dependencies:** OD-3
- **Acceptance criteria:** the production IdP issues an MFA `amr`, and support access works only after a step-up.
- **Status:** BLOCKED
- **Progress updates:**
  - 2026-12-09 Claude Code: `hasRecentMfa` fails closed. `openSupportAccess` refuses without MFA (integration-tested).
- **Unblocks with:** Founder decision OD-3
- **Verified results:** the fail-closed path is tested (`tests/integration/core-libraries.test.ts`, support access)
- **Commits / PRs:** `763db40`
- **Claimed paths:** none

### TASK-0016 — Branch protection and required checks on `main`

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:** FI-0006 — "Use main as the official default and protected branch."
- **Assigned agent:** Founder
- **Phase:** cross-phase
- **Priority:** P2
- **Dependencies:** OD-9
- **Acceptance criteria:** `main` requires PR review and the checks `quality`, `integration` and `security`.
- **Status:** BLOCKED
- **Progress updates:**
  - 2026-12-09: GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403). `main` is the default branch.
- **Unblocks with:** the Founder upgrades the plan, makes the repository public, or accepts review by convention
- **Verified results:** `gh api repos/{owner}/{repo}` → `default_branch: main` (2026-12-09)
- **Commits / PRs:** none
- **Claimed paths:** none

### TASK-0017 — Refill a local `.env` written before the F0 fixes

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:** FI-0001 — "Keep production credentials outside the development environment." Agents never read or write `.env`.
- **Assigned agent:** Founder (on each development machine)
- **Phase:** F1
- **Priority:** P3
- **Dependencies:** none
- **Acceptance criteria:** the local `.env` has all variables from `.env.example`, including `DATABASE_WORKER_URL`, and `pnpm run db:bootstrap` succeeds.
- **Status:** BLOCKED
- **Progress updates:** none
- **Unblocks with:** the Founder, on their own machine
- **Verified results:** not verifiable by agents, by design
- **Commits / PRs:** none
- **Claimed paths:** none
