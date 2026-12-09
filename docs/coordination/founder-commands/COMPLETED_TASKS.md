# Completed and cancelled tasks

Closed tasks, newest first, with their verified results. Rules and template: `README.md`. "Completed" means the agent finished and verified the work. The Founder approves it only by merging it into `main`.

---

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
- **Status:** COMPLETED. Unmerged, in PR #3.
- **Progress updates:**
  - 2026-12-09 Claude Code: integrated. It also moved the F1 work onto the new `main` and renumbered the F1 ADRs to 0013–0016.
- **Verified results:** `pnpm run verify` exit 0; `pnpm run test:integration` exit 0 (39/39 at that commit); `sha256sum -c SHA256SUMS` 6/6 OK
- **Commits / PRs:** `155c142` on `claude/f1-core-17968332289400` (PR #3)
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
