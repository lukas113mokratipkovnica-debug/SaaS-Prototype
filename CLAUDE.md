# CLAUDE.md

@AGENTS.md

## Claude Code specifics

### Start of every session

1. Synchronize with GitHub first (`docs/coordination/PROTOCOL.md` §3): `git fetch origin`, `git status`, then compare `origin/main` (approved) with the active development branch (unmerged). Never discard uncommitted work.
2. Read `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` from the newest branch (short). Do not re-read the specification PDFs; use `docs/ARCHITECTURE.md` and Grep the spec only for the section you need.
3. Check open PRs and issues with `gh api` (REST only in cloud sessions) for notes from the Founder or Claude Project.

### Project Synchronization Protocol (permanent, ADR-0017)

GitHub is the single source of truth between Claude Project and Claude Code. The full procedure is in `docs/coordination/PROTOCOL.md`. The owner's text is in `docs/specifications/SaaS_Prototype_Project_Synchronization_Protocol.txt`.

- After every phase and significant milestone (protocol §2), update `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md`. Cover completed tasks, the branch, commit references, verified test results with commands and exit codes, blockers, and next priorities. Commit and push them to the active development branch. Do this without being asked.
- Never merge, push or enable auto-merge into `main`. Final integration is the Founder's alone.
- A push that failed or was not attempted means the work is **not synchronized**. Say so. Never assume another session, Claude Project or the Founder can see uncommitted or unpushed work.
- Report every synchronization limit explicitly, such as no GitHub access, a refused push, or a branch that diverged from `main`.

### Project agents (`.claude/agents/`)

Use them only when they add value; each spawn re-reads context and costs budget.

| Agent                     | When                                        | Writes code?        |
| ------------------------- | ------------------------------------------- | ------------------- |
| `principal-architect`     | architecture decisions, ADRs, phase gates   | no (read-only Bash) |
| `backend-engineer`        | Fastify routes, domain services, migrations | yes                 |
| `frontend-engineer`       | Next.js UI, a11y, i18n                      | yes                 |
| `ai-engineer`             | gateway, router, tool registry, evals       | yes                 |
| `data-engineer`           | schema, RLS, migrations, query plans        | yes                 |
| `infrastructure-engineer` | compose, CI, supply chain tooling           | yes                 |
| `qa-engineer`             | tests and gate evidence                     | tests only          |
| `security-auditor`        | independent review before merge             | no (read-only Bash) |
| `research-engineer`       | dependency/model verification               | docs only           |

Implementation and review are separate: the agent (or session) that wrote security-critical code never approves it.

### Project skills (`.claude/skills/`)

`/architecture-review`, `/security-audit`, `/full-diagnostics`, `/feature-construction`, `/open-source-research`, `/release-validation` (manual only).

### Installed plugins worth using here (verified in this environment)

- Context7 (MCP): current library docs — use before writing code against any library.
- `fastify-backend-skills:*`: Fastify/TypeScript backend patterns.
- `securitymaxxing:*` and `claude-security:*`: security review; `megapowers:*` for planning, debugging and verification discipline.
- Playwright (plugin MCP) once UI exists.

### Guard hooks

`.claude/hooks/guard-bash.mjs` and `guard-files.mjs` run before Bash and file tools: they block destructive git, destructive SQL, remote script execution, production targets and secret access, and ask a human before edits to security-sensitive paths. They are defense in depth, not the security boundary. Test them with `pnpm run test:hooks` after any change.

### Budget discipline

- Prefer targeted Grep/Read over whole-file reads of large documents.
- Do not run agents in parallel unless the lanes are truly independent.
- Keep `docs/HANDOFF.md` current, and pushed, so the next session starts from the repository, not from conversation history.
