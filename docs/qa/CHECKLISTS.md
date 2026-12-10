# Checklists

## A. Before every commit

- [ ] Synced: `git fetch origin && git merge --ff-only origin/dev` (or merged), and nobody else owns the item or paths (`TODO.md`).
- [ ] `pnpm run build` exit 0.
- [ ] `pnpm run verify` exit 0 (format, lint, types, unit, hooks, language, deps).
- [ ] `pnpm run test:integration` exit 0 when the database, API or core changed.
- [ ] New behaviour has a positive test and a negative test (unauthenticated, unauthorized, cross-tenant).
- [ ] A bug fix has a test that failed before the fix; the failure was seen.
- [ ] No test was weakened, skipped or deleted to get green.
- [ ] New dependency: exact pin, row in `docs/INTEGRATIONS.md`, `pnpm run check:deps` exit 0.
- [ ] No secrets, no `.env`, no generated files (`apps/web/AGENTS.md`, `.next`, `test-results`, `tsbuildinfo`).
- [ ] English only; no third-party names in user-facing text; no copied third-party code.
- [ ] The commit body lists the gates and their exit codes.

## B. Before moving `push` (release candidate)

- [ ] Every item in A passed on the exact `dev` commit being promoted.
- [ ] CI is green on that commit (quality, integration, secret scan and audit).
- [ ] `FINDINGS.md` has no open critical, high or medium finding.
- [ ] Security-critical changes since the last `push` have an independent review.
- [ ] No half-finished feature on `dev` (for example a UI without its tests).
- [ ] Fast-forward only. `main` is never touched.
- [ ] `GATES.md`, `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` updated.

## C. Phase gate (F1, F2, F3 …)

- [ ] Every requirement of the phase is traced to code, tests and a commit (traceability file).
- [ ] The phase's exit-gate tests exist and pass.
- [ ] Tenant isolation: every new table has forced RLS, composite keys and a cross-tenant negative test.
- [ ] Every new route has an authentication, permission, idempotency and rate-class decision, and at least one negative HTTP test.
- [ ] Independent `security-auditor` review recorded in `docs/reviews/`; its findings are in `FINDINGS.md`.
- [ ] The module catalog shows statuses that match the evidence.
- [ ] The gate report to the Founder (in Croatian) says READY or NOT READY for human review, with every gate and every open item.

## D. End of every session

- [ ] Everything is committed and pushed; nothing important lives only in the container or a stash.
- [ ] `TODO.md` items updated (owner, status, evidence).
- [ ] New findings are in `FINDINGS.md`; new gate runs are in `GATES.md`.
- [ ] `docs/HANDOFF.md` says what is half-done and what comes next.
- [ ] Any synchronization limit (push refused, branch diverged) is reported to the Founder.

## E. Recurring checks (do not forget)

| Check                                                                     | How often                      |
| ------------------------------------------------------------------------- | ------------------------------ |
| `pnpm audit --audit-level=high`                                           | weekly and before every `push` |
| Stale claims in `TODO.md` (an owner with no commit for 24 hours)          | at the start of every session  |
| `docs/PROJECT_STATUS.md` matches the real branch heads                    | after every milestone          |
| The module catalog matches the code                                       | at every phase gate            |
| Leftovers: stashes, local-only branches, agent worktrees, generated files | at the end of every session    |
| Open Founder questions (`TODO.md` section 0) still open and still needed  | weekly                         |
