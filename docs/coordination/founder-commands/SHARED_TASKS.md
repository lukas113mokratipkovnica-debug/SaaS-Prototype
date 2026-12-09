# Shared tasks and file claims

Tasks that need both agents or the Founder, and the file-claim table that prevents concurrent edits. Rules and template: `README.md`.

## File claims

Before editing a shared path, add or extend a row here, push it to `claude/coordination`, then edit. Never edit a path that another open task claims; ask in `COMMUNICATION_LOG.md`, an issue or the Founder. A claim ends when its task closes.

| Paths                                                                                                                                                                                                    | Claimed by                                                                                                  | Branch                          | Since             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------- |
| `docs/coordination/founder-commands/**`                                                                                                                                                                  | the registry itself (only written on this branch)                                                           | `claude/coordination`           | 2026-12-09T16:38Z |
| `docs/coordination/PROTOCOL.md`, `CLAUDE.md`, `AGENTS.md`, `docs/specifications/README.md`, `docs/specifications/SHA256SUMS`                                                                             | TASK-0008 (Claude Code)                                                                                     | `claude/f1-core-17968332289400` | 2026-12-09T16:38Z |
| `core/**`, `packages/**`, `apps/api/**`, `apps/worker/**`, root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig*.json`, `vitest.config.ts`, `eslint.config.*`, `.github/workflows/**` | TASK-0009 (Claude Code)                                                                                     | `claude/f1-core-17968332289400` | 2026-12-09T16:38Z |
| `database/migrations/` with timestamps `20261209000000`–`20261219235959`                                                                                                                                 | TASK-0009 (Claude Code)                                                                                     | `claude/f1-core-17968332289400` | 2026-12-09T16:38Z |
| `docs/PROJECT_STATUS.md`, `docs/HANDOFF.md`, `docs/TEST_REPORT.md`, `docs/DECISIONS.md`, `docs/INTEGRATIONS.md`, `docs/SECURITY.md`                                                                      | TASK-0009 (Claude Code)                                                                                     | `claude/f1-core-17968332289400` | 2026-12-09T16:38Z |
| `modules/**`                                                                                                                                                                                             | unclaimed. A Phase 03 session reported plans for it (CL-0003); waiting for Founder confirmation (TASK-0014) | —                               | —                 |

Suggested convention for any parallel session, pending Founder confirmation:

- migration timestamps from `20261220000000` onwards;
- ADR numbers from `ADR-0030`;
- its own status file `docs/coordination/threads/<thread>.md` instead of editing `PROJECT_STATUS.md` or `HANDOFF.md`.

---

### TASK-0013 — Phase 02 / F2: Universal Module Engine, Module SDK, composable templates

- **Created:** 2026-12-09, time not recorded (registered 2026-12-09T16:38:38Z)
- **Founder instruction:**
  - FI-0005: "Phase 02: Build the universal workspace engine, extensible catalog architecture, module SDK and composable templates; demonstrate them using representative modules."
  - FI-0009: "… i onda na fazu 2"
- **Assigned agent:** Shared.
  - Claude Project: planning and specification. That covers the manifest spec, the lifecycle design, and a proposal of representative modules for OD-1.
  - Claude Code: implementation and tests.
  - Founder: OD-1 (the representative modules / first vertical).
- **Phase:** F2 / Amendment Phase 02
- **Priority:** P2. It becomes P1 when TASK-0011 is reported.
- **Dependencies:** TASK-0011 (F1 exit-gate report, per FI-0004 and FD-0006); OD-1
- **Acceptance criteria** (Amendment §9, ADR-0011):
  - A new module and a new template can be added through documented interfaces without core changes.
  - Modules from two industries coexist in one workspace.
  - Install, upgrade, disable, migrate and recover are tested.
  - Data and customizations are preserved.
  - Cross-tenant and privilege-escalation negatives pass.
  - Catalog statuses are accurate.
- **Status:** PENDING
- **Progress updates:** none
- **Verified results:** none yet
- **Commits / PRs:** none yet
- **Claimed paths:** none yet. `core/modules/**` and `packages/module-sdk/**` are expected.
