# Completed and cancelled tasks

Closed tasks, newest first, with their verified results. Rules and template: `README.md`. "Completed" means the agent finished and verified the work. The Founder approves it only by merging it into `main`.

---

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
