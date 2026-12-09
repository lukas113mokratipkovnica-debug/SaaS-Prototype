# CLAUDE.md

@AGENTS.md

## Claude Code specifics

### Start of every session

1. Read `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` (short). Do not re-read the specification PDFs; use `docs/ARCHITECTURE.md` and Grep the spec only for the section you need.
2. `git status` — never discard uncommitted work.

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
- Keep `docs/HANDOFF.md` current so the next session starts from the repository, not from conversation history.
