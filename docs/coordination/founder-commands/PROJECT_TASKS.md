# Claude Project tasks

Open tasks for Claude Project: strategic planning, research, supervision and independent review. Rules and template: `README.md`. If Claude Project cannot push, it reports updates through the Founder, an issue or a PR comment. Claude Code then copies them here and cites the source.

---

### TASK-0010 — Independent security review of the F0 fixes and the F1 foundation

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:**
  - FI-0001: "Do not force-push, rewrite history or merge unreviewed critical changes."
  - FI-0008: "Claude Project is responsible for strategic planning, research, supervision and independent reviews."
- **Assigned agent:** Claude Project. It is the author-independent reviewer; Claude Code wrote the code. Fallback, if the Founder prefers: the read-only `security-auditor` agent in a separate Claude Code session, followed by Founder review.
- **Phase:** F1 / Amendment Phase 01
- **Priority:** P0. It blocks a READY verdict for F1. PR #3 was merged by the Founder before the review (FD-0007).
- **Dependencies:** TASK-0003, TASK-0004. Later also TASK-0009.
- **Acceptance criteria:**
  - Findings are traced to file:line with severity (method: `.claude/skills/security-audit`). They cover:
    - tenant isolation (RLS policies, the `withWorkspace` context derivation);
    - authn and sessions;
    - authorization: escalation, last owner, support access;
    - idempotency and outbox;
    - DB roles and grants;
    - guard hooks;
    - CI credentials.
  - Each finding is recorded as a new Claude Code task, or the review states that there are no findings.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-09 Claude Code: an earlier re-review by a subagent was interrupted before it produced a result. Nothing is reviewed yet.
  - 2026-12-09T17:18Z Claude Code: per FI-0014, a read-only `security-auditor` subagent started on `claude/f1-api-179683475822890` (scope: all F1 code incl. PR #3 content, `apps/*`, migrations, CI, and the claims of the F1 threat model). The agent did not write the code. Claude Project may still add its own review.
- **Verified results:** none yet
- **Commits / PRs:** to review, all now in `main`: `7fec562`, `89e56cd` (PR #2); `19e1f51`, `630ac6e`, `763db40` (PR #3)
- **Claimed paths:** none (read-only)

### TASK-0012 — F0 remainder: specification traceability matrix and full risk register

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:** FI-0001 (F0 bootstrap directive; backlog items BL-F0-01 and BL-F0-02)
- **Assigned agent:** Claude Project (research and planning)
- **Phase:** F0 / Amendment Phase 01
- **Priority:** P2
- **Dependencies:** none
- **Acceptance criteria:**
  - Every normative requirement of the specifications maps to a phase, a backlog item and a verification method.
  - The risk register covers every risk field the directive asks for.
  - Both go under `docs/`, on a branch other than `main`.
- **Status:** PENDING
- **Progress updates:** none
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** `docs/traceability/**`, `docs/RISKS.md` (to be created)
