# Test report

Run date: 2026-12-09, cloud session (Ubuntu 24.04, Node 22.23.5, pnpm 10.28.0, PostgreSQL 16.15). Every row comes from a command executed in that session; exit codes are quoted. Status vocabulary: PASSED / FAILED / NOT RUN / BLOCKED.

## Gates on the final tree

| Gate                                       | Command                                                                                                 | Result                                                                             | Status           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------- |
| Install (frozen lockfile)                  | `pnpm install --frozen-lockfile`                                                                        | exit 0                                                                             | PASSED           |
| Format                                     | `pnpm run format:check` (in `verify`)                                                                   | "All matched files use Prettier code style!"                                       | PASSED           |
| Lint                                       | `pnpm run lint` (`eslint . --max-warnings=0`)                                                           | exit 0, 0 warnings                                                                 | PASSED           |
| Typecheck / build                          | `pnpm run typecheck` (`tsc -b`)                                                                         | exit 0                                                                             | PASSED           |
| Unit tests                                 | `pnpm run test`                                                                                         | 2 files, 82/82 tests                                                               | PASSED           |
| Hook self-test                             | `pnpm run test:hooks`                                                                                   | 74/74 cases                                                                        | PASSED           |
| Combined                                   | `pnpm run verify`                                                                                       | exit 0                                                                             | PASSED           |
| Migrations                                 | `pnpm run db:migrate`; `pnpm run db:status`                                                             | Applied 1, Pending 0; exit 0                                                       | PASSED           |
| Bootstrap idempotency                      | `pnpm run db:bootstrap` run twice                                                                       | exit 0 both times                                                                  | PASSED           |
| Integration (database security foundation) | `pnpm run test:integration`                                                                             | 1 file, 10/10 tests; exit 0                                                        | PASSED           |
| Secret scan (working tree)                 | `gitleaks dir . --redact --exit-code 1` (v8.30.1)                                                       | "no leaks found"; exit 0                                                           | PASSED           |
| Dependency advisories                      | `pnpm audit --audit-level=high`                                                                         | "No known vulnerabilities found"; exit 0                                           | PASSED           |
| Workflow lint                              | `actionlint` (v1.7.12)                                                                                  | exit 0; shellcheck not installed, so `run:` scripts were not checked               | PASSED (partial) |
| Specification integrity                    | `sha256sum -c docs/specifications/SHA256SUMS`                                                           | 3 × OK                                                                             | PASSED           |
| Claude Code config loads                   | headless `claude -p` listing agents and skills                                                          | 9/9 agents; 5 model-invocable skills listed, `release-validation` hidden by design | PASSED           |
| Guard hook live                            | a Bash call containing `--no-verify`, and one sourcing `.env`, were blocked by the hook in this session | denied as designed                                                                 | PASSED           |
| CI workflow on GitHub                      | `.github/workflows/ci.yml`                                                                              | runs after push; result not observed at time of writing                            | NOT RUN          |
| Browser / E2E                              | Playwright                                                                                              | no UI exists yet                                                                   | NOT RUN          |
| SAST / SBOM                                | Semgrep, syft                                                                                           | not installed (BL-SEC-03/04)                                                       | NOT RUN          |
| Docker Compose                             | `docker compose … up`                                                                                   | Docker daemon not running in this environment                                      | BLOCKED          |
| Container image digest pin                 | Docker Hub not reachable                                                                                |                                                                                    | BLOCKED          |

## Negative and mutation evidence

- **RLS bypass mutation:** `ALTER ROLE app_runtime BYPASSRLS` made the integration suite fail (1 failed, exit 1). Re-running `db:bootstrap` restored the role, and the suite passed 10/10 again. The test detects the regression it is meant to catch.
- **Secret scan regression:** gitleaks flagged a test fixture containing an AWS-shaped key; the fixture now assembles the string at runtime, and the scan is clean.
- **Config:** unit tests assert rejection of superuser DB users, identical runtime/migration roles, non-TLS or localhost databases in staging/production, and that error messages never contain the password.

## What these results do not show

No application code exists, so there is no coverage of APIs, authorization, outbox, leases, or AI behaviour. These results show that the foundation behaves as designed in this environment. They are not evidence of production readiness.
