---
name: feature-construction
description: Build one vertical feature slice in SaaS Prototype end to end — requirement, ADR if needed, contract, migration, service, route, UI, tests, docs — with tenant isolation and idempotency built in. Use when implementing a backlog item; not for exploratory spikes.
argument-hint: '<backlog id or feature description>'
---

# Feature construction

Feature: `$ARGUMENTS`

## 0. Preconditions (stop if any fails)

- A backlog item exists in `docs/BACKLOG.md` with acceptance criteria. If not, write it first and confirm scope with the human owner.
- The feature does not depend on an unverified security boundary (e.g. building on endpoints before authentication/tenancy exist).
- You are on a feature branch, not `main`.

## 1. Understand

- Read the relevant rule files in `.claude/rules/`, the related code, and the relevant spec section (Grep for it; do not read whole PDFs).
- Look up every library API you will use with Context7. Mark anything unverified.

- Assembly first (Amendment V2.3, `.claude/rules/assembly-first.md`): list what this repository and maintained upstream components already provide for the slice. Reuse, configure or extend them; build only the missing part, and write one line on why.

## 2. Design (small)

- Write down: data model changes, API contract (Zod schema → OpenAPI), events emitted, permissions required, failure modes, idempotency key.
- New dependency, service, or cross-cutting pattern → ADR entry in `docs/DECISIONS.md` (status `proposed`).

## 3. Tests first

- Unit tests for domain rules.
- Integration tests against real PostgreSQL as `app_runtime`: happy path, cross-tenant read AND write denied, invalid input rejected, duplicate request returns the original result (idempotency), concurrent conflicting requests keep the invariant.
- UI: Playwright for the user journey incl. forbidden and error states, if UI is in scope.
- Confirm the new tests fail for the right reason.

## 4. Implement in this order

migration (expand only) → repository/queries → domain service → route (validation, auth, tenant context, structured errors) → UI → docs.

## 5. Verify

- `pnpm run verify` (format, lint, typecheck, unit tests) and `pnpm run test:integration`.
- Run the `security-audit` skill on the diff for any change touching auth, tenancy, money, or AI tools; for those, also request an independent review (security-auditor agent) — the author never approves their own security-critical change.

## 6. Document and commit

- Update `docs/PROJECT_STATUS.md`, `docs/BACKLOG.md` (status), `docs/TEST_REPORT.md` (actual results).
- Small focused commits with English messages describing why. Push only to the assigned branch.

## Safety boundaries

No destructive migrations, no disabling RLS, no skipping tests, no real customer data, no external side effects (email, payments, messages) outside explicit test modes.
