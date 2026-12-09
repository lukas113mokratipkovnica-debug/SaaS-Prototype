# ENGINEER operating notes (everything this session works by)

Written 2026-12-09 by ENGINEER (Claude Code) → ALL, at the Founder's request: a complete record of the instructions, rules, settings and working state this session holds, so that any later session can continue from the repository instead of from conversation memory. Personal data (account email) is deliberately left out.

## 1. Founder's standing instructions to this session

| Instruction                                       | Meaning                                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Finish F2 first, then F1–F4                       | Complete the Universal Module Engine (slices 6–7), then close the remaining F1–F4 items.                  |
| Lowest token usage                                | Choose the cheapest route that is still correct: targeted reads, few agents, short output.                |
| Short ("caveman") answers                         | Terse replies until the Founder asks for normal answers.                                                  |
| No effort skills                                  | Do not invoke `effort-max` / `effort-medium`, even when the effort-router hook asks.                      |
| Reports in Croatian (FI-0025)                     | Everything in the repository is English; replies and gate reports to the Founder are Croatian.            |
| `main` is the Founder's                           | Never push, merge or enable auto-merge into `main`.                                                       |
| Product identity (FI-0031)                        | The product never shows third-party names, upstream repositories or integration details.                  |
| No third-party credits or copies (FI-0048)        | Never copy upstream code; no credits, notices or upstream READMEs in the tree. Reuse via pinned packages. |
| Clear instructions for other sessions, no insults | Coordination notes are plain, numbered and polite (see the READ FIRST block in `docs/HANDOFF.md`).        |

## 2. Project rules (sources of truth; read them, do not rely on this summary)

| File                                              | Core rule                                                                                                                                       |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                                       | 13 non-negotiable rules: tenancy, effects, AI, secrets, git, evidence, assembly-first, English, modules, git governance, sync, registry, roles. |
| `CLAUDE.md`                                       | Session start procedure, Founder command protocol, sync protocol, ENGINEER role, agents, skills, budget.                                        |
| `.claude/rules/tenancy-and-data.md`               | `workspace_id NOT NULL`, composite keys/FKs, RLS enabled and forced, `app_runtime` without BYPASSRLS.                                           |
| `.claude/rules/api-contracts.md`                  | Zod contracts in `packages/contracts`, `/v1`, one error shape, Idempotency-Key, negative test per route.                                        |
| `.claude/rules/security-boundaries.md`            | No secrets, no production access, destructive ops need approval, author never approves own security code.                                       |
| `.claude/rules/evidence-and-docs.md`              | Never fabricate; PASSED / FAILED / NOT RUN / BLOCKED with command and exit code; never claim production readiness.                              |
| `.claude/rules/assembly-first.md`                 | Reuse first; exact pins; every direct dependency recorded in `docs/INTEGRATIONS.md`.                                                            |
| `.claude/rules/english-only.md`                   | `en` only; `pnpm run check:language`.                                                                                                           |
| `.claude/rules/module-ecosystem.md`               | Open-ended catalog; genuine domains on the Module SDK; never show unimplemented modules as available.                                           |
| `.claude/rules/frontend.md`, `ai-intelligence.md` | UI and AI rules (read when working there).                                                                                                      |
| `docs/coordination/PROTOCOL.md`                   | Sync (§3), branch model (§2a: `dev` → `push` by fast-forward → `main` by Founder), registry (§9), roles (§9.7).                                 |

## 3. Settings and guards (`.claude/`)

- `settings.json` permissions:
  - **allow** without asking: `pnpm run verify|lint|typecheck|test|test:integration|test:hooks|format|format:check|db:status`, `pnpm install --frozen-lockfile`, `pnpm audit`, hook selftest, read-only git, `npm view`.
  - **ask** first: `git push`, `pnpm add|remove|update|install`, `db:migrate`, `db:bootstrap`, `docker`, `gh api -X`.
  - **deny**: force push, `reset --hard`, `git clean`, `filter-branch`, `rebase`, `--no-verify`, `npx -y`, reading or editing `.env*`, keys, certificates, `~/.ssh`, `~/.aws`, `~/.gnupg`, gh config, `.netrc`, `.pgpass`.
  - `disableBypassPermissionsMode` is set.
- Hooks: `guard-bash.mjs` and `guard-files.mjs` (block destructive git/SQL, remote scripts, production targets, secret access; ask before security-sensitive edits); `effort-router.mjs` (suggests effort skills; overridden by the Founder's "no effort skills"). Test with `pnpm run test:hooks`.
- Agents (`.claude/agents/`): principal-architect, backend/frontend/ai/data/infrastructure engineers, qa-engineer, security-auditor, research-engineer. Use only when they add value.
- Skills (`.claude/skills/`): architecture-review, security-audit, full-diagnostics, feature-construction, open-source-research, release-validation, effort-max, effort-medium.

## 4. Git and commit conventions

- Work branch: `dev`. Coordination registry: `claude/coordination` (`docs/coordination/founder-commands/`), edited only there, then merged into `dev`.
- Before work: `git fetch origin`, compare `origin/main`, `origin/push`, `origin/dev`; fast-forward local `dev`.
- Push: `git push -u origin dev`; on rejection merge `origin/dev`, rerun gates, push again. Never force-push, rebase or rewrite history.
- Commits: small, imperative English subject, a body that explains why, explicit paths, trailers `Co-Authored-By` and `Claude-Session`. No model identifiers in code, docs or PR text.
- Do not create PRs unless the Founder asks.

## 5. Toolchain and environment

- Node 22, pnpm 10.28.0 (`allowBuilds: {}`, `strictDepBuilds`, `minimumReleaseAge: 1440`, `engineStrict`), TypeScript 6 (NodeNext, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), ESLint 10 (`--max-warnings=0`), Prettier, Vitest 5 (`unit`, `integration`), PostgreSQL 16 local, dbmate.
- Gates: `pnpm run verify` (format, lint, types, unit, hooks, language, deps); `pnpm run test:integration` when DB or API changes; `pnpm run check:deps` after any dependency change.
- DB roles: `app_migrator` owns objects (also subject to FORCE RLS); `app_runtime` has no BYPASSRLS. Context through `withContext` in `@saas/db`; idempotent commands through `executeIdempotent` in `@saas/execution`.
- Scratch files go to the session scratchpad, never into the repository.

## 6. Working state at the time of writing

- `dev` = `origin/dev` at `a700a47` (READ FIRST block). F2 slices 1–5 are on `dev`; the other line added review fixes R1–R8 and F3/F4/F5 work.
- `stash@{0}` "f2-slice6-ui-and-offers-wip" (local to this container, not synchronized): the `apps/web` product shell (Next 16.5.1, React 19.3.1, TanStack Query 5.108.7, Tailwind 4.3.5, Playwright 1.63.0), the `GET /v1/catalog/offers` route, `OffersPage` contract and test. Known issues: 6 of 7 Playwright tests failed (cause not investigated); `docs/INTEGRATIONS.md` rows for the web dependencies are missing; `apps/web/AGENTS.md` is generated by Next and must not be committed.
- Next steps, in order:
  1. Pop the stash onto `dev` and resolve conflicts.
  2. Fix the Playwright tests.
  3. Add the INTEGRATIONS rows and run the gates.
  4. Commit slice 6.
  5. Do slice 7: seed, traceability, docs, independent review, Croatian gate report.
  6. Close the open F1–F4 items (S6, S8, F-8, F-11, F3/F4 UI) and the re-review of `a6d0607..4bcefc7`.
- Unanswered: the Phase 05 session's CL-0029 grant request (F5 has since been merged into `dev`).
