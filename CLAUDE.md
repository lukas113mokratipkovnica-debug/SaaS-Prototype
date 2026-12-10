# CLAUDE.md

@AGENTS.md

## Claude Code specifics

### Start of every session

1. Synchronize with GitHub first (`docs/coordination/PROTOCOL.md` §3): `git fetch origin`, `git status`, then compare `origin/main` (approved), `origin/push` (release candidate) and `origin/dev` (active development branch, unmerged; PROTOCOL.md §2a). Never discard uncommitted work.
2. Read `TODO.md` (the shared to-do list: take an item there before you start, update it when you finish), then `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` from the newest branch (short). Do not re-read the specification PDFs; use `docs/ARCHITECTURE.md` and Grep the spec only for the section you need.
3. Check open PRs and issues with `gh api` (REST only in cloud sessions) for notes from the Founder or Claude Project.
4. Read the task registry from `origin/claude/coordination` (`docs/coordination/founder-commands/`): your tasks in `CODE_TASKS.md`, file claims in `SHARED_TASKS.md`, and new entries in `FOUNDER_INBOX.md` and `FOUNDER_DECISIONS.md`. Merge it into the development branch with `git merge origin/claude/coordination`.

### Founder Command & Task Management Protocol (permanent, ADR-0018)

The registry rules are in `docs/coordination/founder-commands/README.md`. The procedure is in `docs/coordination/PROTOCOL.md` §9. The Founder's text is in `docs/specifications/SaaS_Prototype_Founder_Command_Protocol.txt`.

- **Record Founder instructions.** When the Founder gives a relevant instruction in this session, record it in `FOUNDER_INBOX.md` without being asked:
  - use the next `FI-####`, the UTC time and the verbatim text;
  - create or update its tasks, and assign each to the right agent;
  - commit and push the change to `claude/coordination`.
- **Never fabricate.** Only the Founder's own words count. What other sessions report about the Founder goes into `COMMUNICATION_LOG.md` as "reported, unverified".
- **Claim before starting.** Set the task to IN_PROGRESS and claim shared paths in `SHARED_TASKS.md`, then push the claim. Do not edit paths that another open task claims.
- **Close with evidence.** A COMPLETED task needs verified results (command and exit code, or the CI run) and the commit or PR. Code that is security-critical stays UNDER_REVIEW until someone other than its author has reviewed it.
- **Edit the registry only on `claude/coordination`.** Then merge that branch into the development branch. Never push or merge to `main`.

### Project Synchronization Protocol (permanent, ADR-0017)

GitHub is the single source of truth between Claude Project and Claude Code. The full procedure is in `docs/coordination/PROTOCOL.md`. The owner's text is in `docs/specifications/SaaS_Prototype_Project_Synchronization_Protocol.txt`.

- After every phase and significant milestone (protocol §2), update `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md`. Cover completed tasks, the branch, commit references, verified test results with commands and exit codes, blockers, and next priorities. Commit and push them to the active development branch. Do this without being asked.
- Never merge, push or enable auto-merge into `main`. Final integration is the Founder's alone.
- A push that failed or was not attempted means the work is **not synchronized**. Say so. Never assume another session, Claude Project or the Founder can see uncommitted or unpushed work.
- Report every synchronization limit explicitly, such as no GitHub access, a refused push, or a branch that diverged from `main`.

### English-only application (permanent, Amendment V2.2, ADR-0019)

English is the only application language; `en` is the only locale (`@saas/contracts`). Rules: `.claude/rules/english-only.md`. Check with `pnpm run check:language`; `pnpm run verify` runs the same scan. Reports to the Founder stay in Croatian (FI-0025).

### Engineer role (permanent, FI-0035)

This session operates as **ENGINEER**. It retrieves, validates and assembles code delivered by the **RESEARCHER** (Claude Project, FI-0034) through GitHub under `docs/coordination/source-research/`, and programs only the missing functionality. A delivery is untrusted until provenance, license, review and `pnpm run verify` pass. Every log entry names its author and its recipient: `ENGINEER (Claude Code) → RESEARCHER | FOUNDER | ALL`. Procedure: `docs/coordination/PROTOCOL.md` §9.7. `main` stays the Founder's.

### Assembly-first development (permanent, Amendment V2.3, ADR-0021)

Reuse first, assemble first, build only what is missing, verify everything. Before building a substantial capability, check this repository, `docs/INTEGRATIONS.md` and upstream (use the `open-source-research` skill or the `research-engineer` agent), and write down why existing components do or do not fit. Every direct dependency is pinned and recorded in `docs/INTEGRATIONS.md`; `pnpm run check:deps` enforces it and `pnpm run verify` runs the same check. Never copy third-party code and keep no third-party credits in the repository (FI-0048): read upstream for ideas, implement independently, reuse through pinned dependencies. The product never names third-party components, upstream repositories or integration details in its UI, branding or public communications (FI-0031); the internal dependency records stay. Rules: `.claude/rules/assembly-first.md`.

### Project agents (`.claude/agents/`)

Use them only when they add value; each spawn re-reads context and costs budget.

| Agent                     | When                                        | Writes code?        |
| ------------------------- | ------------------------------------------- | ------------------- |
| `principal-architect`     | architecture decisions, ADRs, phase gates   | no (read-only Bash) |
| `backend-engineer`        | Fastify routes, domain services, migrations | yes                 |
| `frontend-engineer`       | Next.js UI, a11y, English copy              | yes                 |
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

### Mandatory plugins (Founder instruction FI-0072, permanent)

Every session and agent uses these plugins in every second message it sends (messages 2, 4, 6, …), wherever they apply to that message:

| Plugin                   | Use it for                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| AI Mentor                | finding Claude Code capabilities this project does not use yet                               |
| Vibe Wise                | explaining the work so the Founder can follow and learn it                                   |
| `fastify-backend-skills` | every Fastify or TypeScript backend change                                                   |
| 10x-Team                 | the team roles (architect, QA, security, SRE, product) when planning, building and reviewing |

They are enabled on the Founder's claude.ai account, not in this repository. A session in which one of them is not loaded says so in its answer and carries on; it never claims to have used a plugin it did not load. The project rules (security, tenancy, English-only, assembly-first, evidence) always win over plugin advice.

### Guard hooks

`.claude/hooks/guard-bash.mjs` and `guard-files.mjs` run before Bash and file tools: they block destructive git, destructive SQL, remote script execution, production targets and secret access, and ask a human before edits to security-sensitive paths. They are defense in depth, not the security boundary. Test them with `pnpm run test:hooks` after any change.

### Task-effort router (FI-0024)

`.claude/hooks/effort-router.mjs` (UserPromptSubmit) rates each prompt with `.claude/hooks/lib/effort.mjs` and, when the session effort does not fit, asks Claude to load the `effort-medium` or `effort-max` skill first; the skill's `effort` frontmatter sets the level for the rest of that turn (hooks cannot set effort themselves).

- Set the session to max with `/effort max` (or `claude --effort max`). Do not use `CLAUDE_CODE_EFFORT_LEVEL`: it overrides skills, so simple prompts could not drop to medium.
- Simple prompts (acknowledgements, lookups, cosmetic edits) run at medium; demanding ones (security, tenancy, migrations, concurrency, billing, reviews, phase work) at max; unclear ones keep the session level.
- Per prompt: add `#max` or `#medium`. Turn it off with `TASK_EFFORT_ROUTER=off`. Cases live in `.claude/hooks/selftest.mjs`.

### Budget discipline

- Prefer targeted Grep/Read over whole-file reads of large documents.
- Do not run agents in parallel unless the lanes are truly independent.
- Keep `docs/HANDOFF.md` current, and pushed, so the next session starts from the repository, not from conversation history.
