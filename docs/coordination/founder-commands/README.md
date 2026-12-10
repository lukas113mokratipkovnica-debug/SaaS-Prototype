# Founder Command Center

The shared task registry between the Founder, Claude Project and Claude Code. Permanent (Founder instruction FI-0008, 2026-12-09). GitHub is the single source of truth. The registry lives on the coordination branch **`claude/coordination`**. Development branches merge it read-only (see "Branches" below).

## Protocol (verbatim, as given by the Founder on 2026-12-09)

> PERMANENT FOUNDER COMMAND & TASK MANAGEMENT PROTOCOL
>
> Establish a shared Founder Command Center within the SaaS-Prototype GitHub repository under docs/coordination/founder-commands/.
>
> Create and maintain:
>
> - FOUNDER_INBOX.md
> - PROJECT_TASKS.md
> - CODE_TASKS.md
> - SHARED_TASKS.md
> - COMPLETED_TASKS.md
> - BLOCKED_TASKS.md
> - COMMUNICATION_LOG.md
> - FOUNDER_DECISIONS.md
>
> Whenever the Founder provides a relevant instruction, record it automatically and assign it to the appropriate agent.
>
> Every task must contain:
>
> - Unique task ID.
> - Date and timestamp.
> - Original Founder instruction.
> - Assigned agent.
> - Development phase.
> - Priority.
> - Dependencies.
> - Acceptance criteria.
> - Current status.
> - Progress updates.
> - Verified results.
> - Related Git commits or pull requests.
>
> Supported statuses:
>
> PENDING, ASSIGNED, IN_PROGRESS, UNDER_REVIEW, BLOCKED, COMPLETED, CANCELLED.
>
> Both Claude Project and Claude Code must synchronize with the shared task registry before beginning new work and after every significant milestone.
>
> Claude Project is responsible for strategic planning, research, supervision and independent reviews.
>
> Claude Code is responsible for implementation, integration, testing and optimization.
>
> Prevent duplicate work, conflicting assignments and concurrent file modification conflicts.
>
> Use a dedicated coordination branch accessible to both agents. Preserve ongoing development and never automatically push or merge into main.
>
> GitHub Issues may supplement the task registry where supported.
>
> Never record credentials, secrets or unrelated private conversation content.
>
> Founder decisions take precedence over agent-generated proposals. Agents must never fabricate Founder instructions or approvals.
>
> Integrate this protocol into CLAUDE.md, AGENTS.md and docs/coordination/PROTOCOL.md.
>
> GitHub remains the single source of truth.
>
> The Founder retains exclusive authority over final decisions and integration into main.

## Files

| File                   | Holds                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `FOUNDER_INBOX.md`     | Every relevant Founder instruction, verbatim, with its ID (`FI-####`) and the task IDs it produced               |
| `PROJECT_TASKS.md`     | Open tasks assigned to **Claude Project**: strategic planning, research, supervision, independent review         |
| `CODE_TASKS.md`        | Open tasks assigned to **Claude Code**: implementation, integration, testing, optimization                       |
| `SHARED_TASKS.md`      | Open tasks that need both agents or the Founder, plus the **file-claim table** that prevents concurrent edits    |
| `COMPLETED_TASKS.md`   | Closed tasks: COMPLETED and CANCELLED, with their verified results                                               |
| `BLOCKED_TASKS.md`     | Tasks in status BLOCKED, each with what unblocks it and who owns that                                            |
| `COMMUNICATION_LOG.md` | Agent-to-agent and agent-to-Founder coordination events (`CL-####`). Facts only, no private conversation content |
| `FOUNDER_DECISIONS.md` | Decisions the Founder made (`FD-####`), and open questions that only the Founder can answer                      |

## Rules

1. **Recording.**
   - When the Founder gives a relevant instruction in any session, that session records it in `FOUNDER_INBOX.md`, verbatim. Long directives may be stored as a verbatim excerpt that says where the full text lives.
   - The same session creates or updates the tasks the instruction produces and assigns each to one agent.
   - "Relevant" means it changes scope, priority, process, a decision or an assignment.
   - Small talk and unrelated private content are never recorded.
2. **Never fabricate.**
   - Only words the Founder actually wrote count as a Founder instruction or approval.
   - What another agent or session reports about the Founder goes into `COMMUNICATION_LOG.md` as "reported, unverified" until the Founder confirms it.
   - An earlier time that was not recorded is written as "time not recorded", never invented.
3. **IDs.** IDs are never reused, and the next number is the highest existing one plus 1.
   - Founder instructions: `FI-####`.
   - Tasks: `TASK-####`, a single sequence across all task files.
   - Decisions: `FD-####`.
   - Log entries: `CL-####`.
4. **One place per task.**
   - An open task lives in the file of its assignee: `PROJECT_TASKS`, `CODE_TASKS` or `SHARED_TASKS`.
   - A BLOCKED task moves to `BLOCKED_TASKS`.
   - A COMPLETED or CANCELLED task moves to `COMPLETED_TASKS`.
   - A task is never in two files.
5. **Statuses.**
   - Allowed: PENDING, ASSIGNED, IN_PROGRESS, UNDER_REVIEW, BLOCKED, COMPLETED, CANCELLED.
   - COMPLETED requires verified results: the command, the exit code or CI run, and the commit or PR.
   - Security-critical work goes to UNDER_REVIEW until someone other than its author has reviewed it.
6. **Required fields:** every task carries all twelve fields of the protocol (template below). Unknown values are written as "none" or "not yet", never left out.
7. **No duplicate work.**
   - Before starting, an agent reads the registry. If a task for the same outcome exists, it works on that task instead of creating a new one.
   - An agent claims a task by setting the assignee and IN_PROGRESS and pushing that change **before** starting.
8. **No concurrent file conflicts.**
   - Before editing shared paths, an agent adds a row to the file-claim table in `SHARED_TASKS.md` and pushes it.
   - Shared paths are anything outside a module folder that the agent owns: root config, `core/*`, `packages/*`, migrations, the status docs.
   - An agent never edits a path that another task claims. It asks through the log, an issue or the Founder.
   - A claim is released when its task closes.
9. **Founder precedence.**
   - A Founder decision overrides any agent proposal.
   - Agents may propose and write them under "Proposals", marked as proposals.
   - Only the Founder approves.
10. **Never in the registry:** secrets, credentials, tokens, `.env` values, personal data beyond the Founder's own instructions, or private conversation content.

## Branches

- **`claude/coordination`** (based on `main`, documentation only) is the single home of these files.
  - Registry edits are committed there and pushed right away. Never push to `main`.
  - It holds nothing but this folder, so the Founder can merge it into `main` at any time without pulling in unreviewed code.
- If the Founder merges `claude/coordination` into `main` and the branch is then deleted, the next agent that needs it re-creates it from `main` under the same name. Its content is already in `main`, so nothing is rewritten.
- **Development branches** (for example `claude/f1-api-*`) merge `claude/coordination` with a normal `git merge`, never a rebase, to read the latest registry.
  - They do not edit `founder-commands/` themselves.
  - So the merge never conflicts, and the registry has one writer branch.
- **Claude Project:**
  - It reads the registry from `claude/coordination`.
  - If it cannot push, it gives its task updates to the Founder or posts them as an issue or PR comment, and Claude Code transcribes them, citing the source.
  - The registry is the record; issues supplement it.

## Task template

```markdown
### TASK-0000 — <short title>

- **Created:** 2026-12-09T00:00:00Z (or "2026-12-09, time not recorded")
- **Founder instruction:** FI-0000 — "<verbatim quote or excerpt>"
- **Assigned agent:** Claude Code | Claude Project | Founder | Shared (<who does what>)
- **Phase:** F1 / Amendment Phase 01
- **Priority:** P0 (blocking) | P1 (current phase) | P2 (next) | P3 (later)
- **Dependencies:** TASK-…, FD-…, OD-… or none
- **Acceptance criteria:** <checkable statements>
- **Status:** PENDING | ASSIGNED | IN_PROGRESS | UNDER_REVIEW | BLOCKED | COMPLETED | CANCELLED
- **Progress updates:**
  - 2026-12-09T00:00:00Z <agent>: <what changed>
- **Verified results:** <command → exit code / CI run, or "none yet">
- **Commits / PRs:** <sha, PR #> or "none yet"
- **Claimed paths:** <paths> or none
```
