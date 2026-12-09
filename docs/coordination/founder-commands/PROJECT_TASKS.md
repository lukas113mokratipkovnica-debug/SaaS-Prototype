# Claude Project tasks

Open tasks for Claude Project: strategic planning, research, supervision and independent review. Rules and template: `README.md`. If Claude Project cannot push, it reports updates through the Founder, an issue or a PR comment. Claude Code then copies them here and cites the source.

---

### TASK-0021 — Phase 04 / F4 design and implementation plan (digital workforce)

- **Created:** 2026-12-09T17:25:24Z
- **Founder instruction:** FI-0016 — "Mozes li fazu 4…"; FI-0008 ("Claude Project is responsible for strategic planning, research, supervision and independent reviews.")
- **Assigned agent:** Claude Project (planning only, project thread `rnzj5f`). Implementation is a later Claude Code task, opened only after the F4 entry gate in the plan is met and the Founder approves.
- **Phase:** F4 / Amendment Phase 04 (planning ahead of the F1–F3 gates)
- **Priority:** P2 (next phase; must not slow F1–F3)
- **Dependencies:** TASK-0020 (F1 fixes), TASK-0013 (F2 Module SDK, manifest, entitlements), TASK-0019 (F3 modules and HTTP routes), OD-5 (model providers and AI budget), OD-8 (legal review)
- **Acceptance criteria:**
  - A plan in `docs/plans/f4/` covers: entry gate and dependencies on F1–F3; the three independent axes (tier, autonomy, permissions); agent identity; Policy Guard; tool registry and tool contracts; model gateway and router; memory and knowledge; budgets and approvals; the execution pipeline of spec §12; threat model; evaluation split (deterministic vs real-model); work breakdown; exit gate; open Founder decisions.
  - It writes no application code and edits no path claimed by another task.
  - Every requirement cites the specification section it comes from.
- **Status:** IN_PROGRESS
- **Progress updates:**
  - 2026-12-09T17:25:24Z Claude Project: read the registry, `main`, the F1 branch (`a0765bd`) and the F3 branch (`9fe4901`); started on `claude/project-thread-rnzj5f`.
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** `docs/plans/f4/**` (new) on `claude/project-thread-rnzj5f`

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
- **Status:** COMPLETED (first pass; re-review of the TASK-0020 fixes is part of TASK-0020)
- **Progress updates:**
  - 2026-12-09 Claude Code: an earlier re-review by a subagent was interrupted before it produced a result. Nothing is reviewed yet.
  - 2026-12-09T17:18Z Claude Code: per FI-0014, a read-only `security-auditor` subagent started on `claude/f1-api-179683475822890` (scope: all F1 code incl. PR #3 content, `apps/*`, migrations, CI, and the claims of the F1 threat model). The agent did not write the code. Claude Project may still add its own review.
  - 2026-12-09T17:24Z Claude Code: the `security-auditor` subagent reported (read-only, code at `06825a9`). **No Critical or High.** One Medium, five Low, seven Info:
    - M1: an invitation outlives the inviter's authority, so a removed owner can re-enter as owner.
    - L1: the module host lets support actors run write commands.
    - L2: `auth_time` falls back to `iat`, and single methods count as MFA.
    - L3: support grants are not bound to a session, cannot be revoked, and ignore workspace status.
    - L4: in-workspace denials are not persisted.
    - L5: poison outbox events are reclaimed forever.
    - Threat-model claims T8, T9 and T10 are incomplete.
    - Fixes in TASK-0020. Claude Code verified M1, L1, L3, L4 and L5 against the code before accepting them. Not run by the reviewer: F1 lockfile audit, tests, gitleaks (CI and the author session run them).
- **Verified results:** findings report of the `security-auditor` subagent, summarized in `docs/SECURITY.md` → "F1 independent review" on the development branch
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
