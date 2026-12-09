# Project status

Updated: 2026-12-09, Claude Code cloud session, per the Project Synchronization Protocol (`docs/coordination/PROTOCOL.md`, ADR-0017).

**Phase:** Amendment **Phase 01** = F0 + F1.

- F0 is complete except BL-F0-01 (traceability matrix) and BL-F0-02 (full risk register).
- **F1 Core Foundation is in progress.** The database layer and core libraries exist. The API, worker, login flow and exit-gate tests do not. **The F1 exit gate is NOT met.**
- Phase 02 (F2: Universal Module Engine) has not started. It starts only after the F1 exit gate passes and the Founder approves.

**Product features:** none usable by a person yet.
**Production readiness:** not claimed. No environment beyond local development exists.
**Controlling requirements:** Architecture Amendment V2.1 (ADR-0011), Git governance (ADR-0012), Project Synchronization Protocol (ADR-0017), Founder Command & Task Management Protocol (ADR-0018).
**Task registry:** `docs/coordination/founder-commands/` on branch `claude/coordination`. Open tasks, blockers and Founder questions are tracked there; this file summarises them.

## Branches (checked with `git fetch` and `gh api` on 2026-12-09)

| Branch                          | Role                                                                                                                                                                                                                                                    | Head                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main` (default)                | approved releases, Founder only                                                                                                                                                                                                                         | `95ed049`: merge of **PR #3** (F1 schema, core libraries, Synchronization Protocol, through `763db40`), merged by the Founder 2026-12-09T16:42:41Z; includes PR #1 and PR #2 |
| `claude/f1-api-179683475822890` | **active development branch** (F1 remainder), unmerged                                                                                                                                                                                                  | based on `95ed049`                                                                                                                                                           |
| `claude/coordination`           | **coordination branch**: Founder Command Center registry only (ADR-0018); development branches merge it                                                                                                                                                 | based on `main`; holds only `docs/coordination/founder-commands/`                                                                                                            |
| `claude/f1-core-17968332289400` | superseded. Its PR #3 is merged. The Founder deleted it after the merge, then a Claude Code push re-created it at 16:45Z with the same content as the first commits of the active branch. Do not continue work on it. Deleting it is the Founder's call | `d445bbf`                                                                                                                                                                    |
| `claude/model-opus-70bb9x`      | superseded (PR #2 merged). Do not continue work on it. Deleting it is the Founder's call                                                                                                                                                                | `1613462`                                                                                                                                                                    |

Unmerged commits on the active branch, on top of `main`:

- merge of `claude/coordination` (Founder Command Center registry, `bbdb9fd`)
- Founder Command & Task Management Protocol integration (ADR-0018)
- the commit that carries this update

## What exists

| Area                                                                                                                                                                                                                                                                     | State                       | Evidence                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Specifications preserved, checksummed and analysed (incl. Amendment V2.1, Git update, Sync Protocol, Founder Command Protocol)                                                                                                                                           | done                        | `docs/specifications/` (`sha256sum -c SHA256SUMS`: 7/7 OK)                                                                           |
| Claude Code configuration: `CLAUDE.md`, `AGENTS.md`, settings, 9 agents, 6 skills, 7 rules, 2 guard hooks                                                                                                                                                                | done                        | hook self-test 190/190                                                                                                               |
| F0 security-audit fixes (H1, H2, M1–M5, L1–L9, I2, I4, I5)                                                                                                                                                                                                               | done, merged in PR #2       | `7fec562`, `89e56cd`. Independent re-review still missing (blocker B1)                                                               |
| Toolchain: pnpm workspace, TS 6.0.3, ESLint 10, Prettier, Vitest 5                                                                                                                                                                                                       | done                        | `pnpm run verify` PASSED                                                                                                             |
| `packages/config`: fail-fast typed config, role-bound database URLs                                                                                                                                                                                                      | done                        | unit tests                                                                                                                           |
| Database roles `app_migrator`, `app_runtime`, `app_worker`; bootstrap                                                                                                                                                                                                    | done                        | integration tests (worker-role, foundation)                                                                                          |
| F1 schema: tenants, workspaces, users, identities, memberships, invitations, sessions, roles/permissions catalog, support access grants, append-only audit and security events, outbox, processed events, action receipts. Forced RLS everywhere except the catalog      | merged (PR #3)              | `database/migrations/20261209150000_core_foundation.sql`; `tests/integration/core-schema.test.ts` 25 tests                           |
| `packages/db` (pool, transaction-local context, error helpers)                                                                                                                                                                                                           | written, integration-tested | `tests/integration/core-libraries.test.ts` (context does not leak across pooled connections)                                         |
| `core/authorization` (role catalog, deny by default, no-escalation rules)                                                                                                                                                                                                | written, unit-tested        | `core/authorization/src/authorization.test.ts`                                                                                       |
| `core/execution` (idempotent commands in the caller's transaction, per-key advisory lock, request hash)                                                                                                                                                                  | written, tested             | unit tests; integration: replay, conflict, concurrent duplicates run once, per-workspace scope                                       |
| `core/identity`, `core/audit`, `core/events`                                                                                                                                                                                                                             | written, integration-tested | provisioning without e-mail linking, sessions, CSRF, revocation; audit isolation; outbox delivery as `app_worker` and consumer dedup |
| `core/tenancy`: membership-derived workspace context, organizations, invitations (verified e-mail must match), role changes without escalation, last-owner protection, deactivation, scoped support access (platform admin + MFA + reason + ≤ 4 h, audited on every use) | written, integration-tested | `tests/integration/core-libraries.test.ts` (24 tests incl. cross-tenant, IDOR, concurrent owner demotion)                            |
| `packages/contracts`                                                                                                                                                                                                                                                     | placeholder only            | `export {};`                                                                                                                         |
| `apps/api` (Fastify, OIDC login, CSRF, rate limits), `apps/worker`, dev IdP, two-org fixtures                                                                                                                                                                            | not started                 | —                                                                                                                                    |
| Threat model, traceability matrix, full risk register                                                                                                                                                                                                                    | not started                 | BL-F0-01/02                                                                                                                          |
| Universal Module Engine, Module SDK, any business module                                                                                                                                                                                                                 | not started                 | Phase 02 / F2 (BL-MOD-\*)                                                                                                            |

## Verified gates on the active branch (2026-12-09, this session)

| Gate                                                                                                 | Command                                             | Result                                                                                 | Status           |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------- |
| Install                                                                                              | `pnpm install --frozen-lockfile`                    | exit 0                                                                                 | PASSED           |
| Fast gates                                                                                           | `pnpm run verify`                                   | exit 0; format, lint, typecheck, unit 229/229, hooks 190/190                           | PASSED           |
| Migrations                                                                                           | `pnpm run db:status`                                | Applied 2, Pending 0                                                                   | PASSED           |
| Integration                                                                                          | `pnpm run test:integration`                         | 4 files, 63/63; exit 0 (three repeated runs of 62 before the catalog test: all passed) | PASSED           |
| Secret scan                                                                                          | `gitleaks dir . --redact --exit-code 1`             | no leaks found; exit 0                                                                 | PASSED           |
| Dependency advisories                                                                                | `pnpm audit --audit-level=high`                     | no known vulnerabilities; exit 0                                                       | PASSED           |
| Workflow lint                                                                                        | `actionlint`                                        | exit 0 (shellcheck not installed)                                                      | PASSED (partial) |
| Spec integrity                                                                                       | `sha256sum -c SHA256SUMS` in `docs/specifications/` | 6/6 OK                                                                                 | PASSED           |
| F1 exit-gate suite (API cross-tenant, IDOR, auth, pooling, outbox end to end, idempotency over HTTP) | —                                                   | not written yet                                                                        | NOT RUN          |
| GitHub CI on the active branch                                                                       | GitHub Actions on PR #3, commit `763db40`           | all 3 jobs success (quality, integration, security)                                    | PASSED           |
| Browser E2E, SAST, SBOM                                                                              | —                                                   | no UI; tools not installed (BL-SEC-03/04)                                              | NOT RUN          |
| Docker Compose                                                                                       | —                                                   | no Docker daemon in the cloud session                                                  | BLOCKED          |

## Blockers

| #   | Blocker                                                                                                            | Owner   | Unblocks with                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------ |
| B1  | The independent re-review of the F0 security fixes and the F1 schema was not completed: the run was interrupted    | Claude  | a `security-auditor` run on the active branch, then Founder review |
| B2  | Real MFA: there is no production IdP, so privileged routes fail closed (ADR-0014)                                  | Founder | OD-3 (identity provider)                                           |
| B3  | Branch protection on `main` is unavailable on the current GitHub plan (HTTP 403)                                   | Founder | OD-9                                                               |
| B4  | Any local `.env` written before the F0 fixes is stale: role passwords changed and `DATABASE_WORKER_URL` is missing | Founder | refill it from `.env.example` on each machine                      |
| B5  | Docker daemon unavailable in cloud sessions                                                                        | env     | local PostgreSQL cluster used instead (HANDOFF option B)           |

## Next priorities (in order)

1. **F1 contracts:** `packages/contracts` (Zod schemas for the `/v1` API, error shape, pagination).
2. **F1 API and worker:**
   - `apps/api`: Fastify `/v1` with OIDC code flow + PKCE against a loopback dev IdP, sessions, CSRF, rate limits, the error shape and correlation IDs;
   - `apps/worker`: outbox delivery as `app_worker`;
   - two-organization fixtures.

   Verify each new dependency and record it in `docs/INTEGRATIONS.md` first.

3. **F1 exit-gate tests over HTTP:**
   - cross-tenant, IDOR, unauthenticated and unauthorized access;
   - RLS, and context leakage through pooled connections;
   - outbox atomicity and dedup;
   - idempotency replay and conflict.

   Then the CI job, and the build and start checks.

4. Threat model, the independent security review (B1), and a Croatian report with READY / NOT READY for Phase 02.
5. Phase 02 / F2 only after the Founder approves the F1 gate.
