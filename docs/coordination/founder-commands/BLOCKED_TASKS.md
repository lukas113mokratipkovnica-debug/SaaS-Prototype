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
- **Acceptance criteria:** `claude/f1-core-17968332289400`, `claude/model-opus-70bb9x` and, after FI-0019, `claude/f1-api-179683475822890` (continued as `dev`), and after FI-0021 `claude/project-thread-fgto52` and `claude/project-thread-rnzj5f` (continued as `project-dev-1` and `project-dev-2`) no longer exist on GitHub. The Founder decides when.
- **Status:** BLOCKED
- **Progress updates:**
  - 2026-12-09T16:50Z Claude Code: verified that the content of both branches is in `main` (FD-0009). `git push origin --delete …` was denied by `.claude/hooks/guard-bash.mjs` (rule `git-push-delete`).
  - The hook cannot see approval given in chat. Claude Code does not bypass it through another route, such as the GitHub API, because it is a security control.
- **Unblocks with:** the Founder deletes both branches on GitHub (Branches page, trash icon)
- **Verified results:** `git cherry -v origin/main origin/claude/model-opus-70bb9x`; `git cherry -v origin/claude/f1-api-179683475822890 origin/claude/f1-core-17968332289400`
- **Commits / PRs:** none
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
