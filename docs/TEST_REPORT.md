# Test report

Run date: 2026-12-09, cloud session (Ubuntu 24.04, Node 22.23.5, pnpm 10.28.0, PostgreSQL 16.15). Every row comes from a command executed in that session; exit codes are quoted. Status vocabulary: PASSED / FAILED / NOT RUN / BLOCKED.

## Gates on the final tree

| Gate                                       | Command                                                                                                 | Result                                                                                                                                                                                                          | Status           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Install (frozen lockfile)                  | `pnpm install --frozen-lockfile`                                                                        | exit 0                                                                                                                                                                                                          | PASSED           |
| Format                                     | `pnpm run format:check` (in `verify`)                                                                   | "All matched files use Prettier code style!"                                                                                                                                                                    | PASSED           |
| Lint                                       | `pnpm run lint` (`eslint . --max-warnings=0`)                                                           | exit 0, 0 warnings                                                                                                                                                                                              | PASSED           |
| Typecheck / build                          | `pnpm run typecheck` (`tsc -b`)                                                                         | exit 0                                                                                                                                                                                                          | PASSED           |
| Unit tests                                 | `pnpm run test`                                                                                         | 2 files, 82/82 tests                                                                                                                                                                                            | PASSED           |
| Hook self-test                             | `pnpm run test:hooks`                                                                                   | 74/74 cases                                                                                                                                                                                                     | PASSED           |
| Combined                                   | `pnpm run verify`                                                                                       | exit 0                                                                                                                                                                                                          | PASSED           |
| Migrations                                 | `pnpm run db:migrate`; `pnpm run db:status`                                                             | Applied 1, Pending 0; exit 0                                                                                                                                                                                    | PASSED           |
| Bootstrap idempotency                      | `pnpm run db:bootstrap` run twice                                                                       | exit 0 both times                                                                                                                                                                                               | PASSED           |
| Integration (database security foundation) | `pnpm run test:integration`                                                                             | 1 file, 10/10 tests; exit 0                                                                                                                                                                                     | PASSED           |
| Secret scan (working tree)                 | `gitleaks dir . --redact --exit-code 1` (v8.30.1)                                                       | "no leaks found"; exit 0                                                                                                                                                                                        | PASSED           |
| Dependency advisories                      | `pnpm audit --audit-level=high`                                                                         | "No known vulnerabilities found"; exit 0                                                                                                                                                                        | PASSED           |
| Workflow lint                              | `actionlint` (v1.7.12)                                                                                  | exit 0; shellcheck not installed, so `run:` scripts were not checked                                                                                                                                            | PASSED (partial) |
| Specification integrity                    | `sha256sum -c docs/specifications/SHA256SUMS`                                                           | 3 × OK                                                                                                                                                                                                          | PASSED           |
| Claude Code config loads                   | headless `claude -p` listing agents and skills                                                          | 9/9 agents; 5 model-invocable skills listed, `release-validation` hidden by design                                                                                                                              | PASSED           |
| Guard hook live                            | a Bash call containing `--no-verify`, and one sourcing `.env`, were blocked by the hook in this session | denied as designed                                                                                                                                                                                              | PASSED           |
| CI workflow on GitHub (first run)          | run 48325131838, commit `05d23dc`                                                                       | `quality` and `security` passed; `integration` FAILED in `db:migrate`: `pq: SSL is not enabled on the server` (dbmate's lib/pq defaults to `sslmode=require`; the CI container has no TLS)                      | FAILED (fixed)   |
| CI workflow on GitHub (after fix)          | run 48325517501, commit `84613ba`                                                                       | all 3 jobs success; job logs show unit 82/82, hook self-test 74/74, migration applied (Applied: 1), integration 10/10, gitleaks "no leaks found" over full history, pnpm audit "No known vulnerabilities found" | PASSED           |
| Browser / E2E                              | Playwright                                                                                              | no UI exists yet                                                                                                                                                                                                | NOT RUN          |
| SAST / SBOM                                | Semgrep, syft                                                                                           | not installed (BL-SEC-03/04)                                                                                                                                                                                    | NOT RUN          |
| Docker Compose                             | `docker compose … up`                                                                                   | Docker daemon not running in this environment                                                                                                                                                                   | BLOCKED          |
| Container image digest pin                 | Docker Hub not reachable                                                                                |                                                                                                                                                                                                                 | BLOCKED          |

## Negative and mutation evidence

- **RLS bypass mutation:** `ALTER ROLE app_runtime BYPASSRLS` made the integration suite fail (1 failed, exit 1). Re-running `db:bootstrap` restored the role, and the suite passed 10/10 again. The test detects the regression it is meant to catch.
- **Secret scan regression:** gitleaks flagged a test fixture containing an AWS-shaped key; the fixture now assembles the string at runtime, and the scan is clean.
- **Config:** unit tests assert rejection of superuser DB users, identical runtime/migration roles, non-TLS or localhost databases in staging/production, and that error messages never contain the password.

## What these results do not show

No application code exists, so there is no coverage of APIs, authorization, outbox, leases, or AI behaviour. These results show that the foundation behaves as designed in this environment. They are not evidence of production readiness.

## Amendment V2.1 integration (2026-12-09, branch `claude/project-thread-d5tggk`, documentation-only change)

| Gate                | Command                                       | Result                                     | Status  |
| ------------------- | --------------------------------------------- | ------------------------------------------ | ------- |
| Install             | `pnpm install --frozen-lockfile`              | exit 0                                     | PASSED  |
| Combined fast gates | `pnpm run verify`                             | exit 0; unit 82/82; hook self-test 74/74   | PASSED  |
| Spec checksums      | `sha256sum -c docs/specifications/SHA256SUMS` | 5/5 OK (incl. the two new files)           | PASSED  |
| Integration tests   | `pnpm run test:integration`                   | not run: no database change in this commit | NOT RUN |
| Module engine tests | —                                             | no module engine exists yet (BL-MOD-*)     | NOT RUN |

## F1 work in progress, rebased onto `main` (2026-12-09, branch `claude/f1-core-17968332289400`)

Run in this cloud session on the tree that contains the F0 security fixes, the F1 core schema, the F1 core libraries and the synchronization-protocol docs.

| Gate                    | Command                                               | Result                                                                                                | Status           |
| ----------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------- |
| Install                 | `pnpm install --frozen-lockfile`                      | exit 0                                                                                                | PASSED           |
| Combined fast gates     | `pnpm run verify`                                     | exit 0; format, lint (0 warnings), typecheck (`tsc -b`), unit 5 files 229/229, hook self-test 190/190 | PASSED           |
| Migrations              | `pnpm run db:status`                                  | Applied 2, Pending 0                                                                                  | PASSED           |
| Integration             | `pnpm run test:integration`                           | 3 files, 39/39; exit 0                                                                                | PASSED           |
| Secret scan             | `gitleaks dir . --redact --exit-code 1`               | "no leaks found"; exit 0                                                                              | PASSED           |
| Dependency advisories   | `pnpm audit --audit-level=high`                       | "No known vulnerabilities found"; exit 0                                                              | PASSED           |
| Workflow lint           | `actionlint`                                          | exit 0; shellcheck not installed                                                                      | PASSED (partial) |
| Specification integrity | `sha256sum -c SHA256SUMS` (in `docs/specifications/`) | 6/6 OK, including the Synchronization Protocol                                                        | PASSED           |
| F1 exit-gate suite      | —                                                     | API, worker and HTTP-level tests do not exist yet                                                     | NOT RUN          |
| CI on this branch       | —                                                     | CI runs on pull requests; none is open for this branch                                                | NOT RUN          |

These results cover the schema (RLS isolation, composite-key integrity, append-only triggers, outbox claiming as `app_worker`, idempotency receipts, sessions) and the unit-tested libraries. They do not cover login, HTTP authorization, or end-to-end outbox delivery. **The F1 exit gate is not met.**

## F1 tenancy milestone (2026-12-09, branch `claude/f1-core-17968332289400`)

| Gate                  | Command                                                                  | Result                                                                                     | Status |
| --------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------ |
| Combined fast gates   | `pnpm run verify`                                                        | exit 0; unit 229/229; hook self-test 190/190                                               | PASSED |
| Integration           | `pnpm run test:integration`                                              | 4 files, 63/63; exit 0. Before the catalog test was added, three repeated runs: 62/62 each | PASSED |
| Source, not build     | unit and library integration tests with `core/execution/dist` moved away | 229/229 and 23/23 passed, so the tests import the sources                                  | PASSED |
| Secret scan           | `gitleaks dir . --redact --exit-code 1`                                  | "no leaks found"                                                                           | PASSED |
| Dependency advisories | `pnpm audit --audit-level=high`                                          | "No known vulnerabilities found"                                                           | PASSED |

**Defects found and fixed in this milestone:**

1. **The test runner used stale builds.** `resolve.conditions` in `vitest.config.ts` never reached Vitest's node (`ssr`) environment. Tests imported `dist/` instead of `src/`. `pnpm run verify` was still correct, because `tsc -b` runs before the tests and refreshes `dist/`. A test run on its own after an edit was not. Fix: `ssr.resolve.conditions = ['source', ...defaultServerConditions]`.
2. **Concurrent duplicate requests could fail instead of replaying.** Two concurrent requests with the same `Idempotency-Key` could both miss the receipt. The second then collided with the first one's business write and returned a domain error (`invitation_open`) instead of the stored response. Fix: a transaction-scoped advisory lock per (workspace, actor, key) is taken before the receipt lookup.
   - Evidence: the concurrent-duplicate test failed reproducibly before the fix (1 failed, 61 passed) and passed after it.
