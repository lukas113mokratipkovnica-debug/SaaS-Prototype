---
name: full-diagnostics
description: Diagnose the health of the SaaS Prototype development environment and repository — toolchain versions, install state, lint/typecheck/tests, database reachability and roles, git state, and config validity. Use at session start after a long gap, when gates fail unexpectedly, or before a handoff.
allowed-tools: Read Grep Glob Bash(node *) Bash(pnpm *) Bash(git *) Bash(psql *) Bash(pg_lsclusters) Bash(docker *) Bash(claude agents)
---

# Full diagnostics

Run every step; never stop at the first failure. Record each result as PASSED / FAILED / NOT RUN / BLOCKED with the command and exit code.

## 1. Repository state

- `git status --short --branch`, `git log --oneline -5`, `git stash list`.
- Uncommitted changes are reported, never discarded.

## 2. Toolchain

- `node --version` (must satisfy `engines.node` in `package.json`), `pnpm --version` (must equal `packageManager`), `psql --version`, `docker --version` and whether the daemon answers (`docker info`).

## 3. Dependencies

- `pnpm install --frozen-lockfile` — fails if the lockfile is out of date (that is a finding, do not regenerate it silently).

## 4. Quality gates

- `pnpm run format:check`, `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`.

## 5. Database (only if `DATABASE_URL` is set in the developer's `.env`)

- `pnpm run db:status` — pending migrations.
- `pnpm run test:integration` — includes the runtime-role privilege checks (no SUPERUSER, no BYPASSRLS, no schema ownership).
- If PostgreSQL is not running, report BLOCKED with how to start it (`docs/HANDOFF.md` → local database).

## 6. Claude Code configuration

- `node .claude/hooks/selftest.mjs` — guard hooks still block destructive commands.
- `claude agents` — the nine project agents are listed.
- Confirm `.claude/settings.json` parses (`node -e "JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8'))"`).

## 7. Root cause

For any FAILED item, find the cause (read the error, the config, the recent diff) before proposing a fix. Do not "fix" by skipping, deleting, or loosening a check.

## 8. Report

```
## Diagnostics — <date> — commit <sha>
| Area | Check | Command | Exit | Status | Notes |
Root causes: ...
Recommended next actions (ordered): ...
```

Update `docs/TEST_REPORT.md` only if asked.
