---
name: architecture-review
description: Review a proposed or implemented change against SaaS Prototype's architecture — module boundaries, data authority, tenancy, transaction/outbox boundaries, dependency direction, and ADR coverage. Use before starting a non-trivial feature, when adding a dependency or service, or at a phase gate.
argument-hint: '[path, branch, or ADR topic]'
allowed-tools: Read Grep Glob Bash(git diff *) Bash(git log *) Bash(git show *) Bash(git status *)
---

# Architecture review

Target: `$ARGUMENTS` (default: the current branch diff against `main`, or the whole repository if `main` does not exist).

## 1. Load context (do not re-read unchanged large specs)

- Read `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/PROJECT_STATUS.md`.
- Only if the question is not answered there, open the relevant section of `docs/specifications/Autonomous_Business_OS_Master_Development_Prompt_v2.md` (use Grep for the section number, then read that range).

## 2. Inspect the change

- `git status`, `git diff --stat <base>...HEAD`, then read every changed file in full.
- Build the dependency picture: which layer imports which (`presentation → api → core/modules → database`; `intelligence` calls the business API, never the database directly).

## 3. Check each invariant (mark PASS / FAIL / N/A with `file:line`)

1. **Boundaries**: business logic does not import UI; agent/AI code does not bypass the business API or touch SQL; modules talk through contracts in `packages/contracts`.
2. **Data authority**: PostgreSQL holds business state and leases; no second source of truth (cache, vector index, workflow engine, event bus) is written as authoritative.
3. **Tenancy**: tenant/workspace context comes from the verified session + membership check; new tables follow `.claude/rules/tenancy-and-data.md`.
4. **Transactions**: business write + receipt + outbox in one transaction; no external side effect inside it; idempotency key with request hash.
5. **Contracts**: one schema source (Zod) generating OpenAPI/types; `/v1` versioning; structured errors.
6. **Complexity budget**: no new service, queue, framework, or orchestrator without an ADR that compares at least two options and names a replacement trigger. No duplicate libraries for the same job.
7. **Assembly first (Amendment V2.3)**: new code that re-implements something the repository or a verified, maintained upstream component already provides is a FAIL unless the reason is written down; every new dependency is pinned and recorded in `docs/INTEGRATIONS.md` (`pnpm run check:deps`).
8. **Failure modes**: timeouts, retries with budget, circuit breaker for external calls; what happens at 10x load and on dependency outage.
9. **Docs**: ADR added/updated for any architectural decision; `docs/ARCHITECTURE.md` still accurate.

## 4. Safety boundaries

Read-only review. Do not edit code. Do not mark an ADR `accepted` — only the human owner accepts.

## 5. Report

```
## Architecture review — <target> — <date>
Verdict: APPROVE | APPROVE WITH CHANGES | BLOCK
| # | Invariant | Status | Evidence (file:line) | Required action |
Risks at 10x: ...
ADRs required: ...
Not reviewed: ...
```
