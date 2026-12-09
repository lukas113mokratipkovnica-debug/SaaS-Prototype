# Project status

**Phase:** F0 Discovery / bootstrap — complete except BL-F0-01 (traceability matrix) and BL-F0-02 (full risk register).
**Product features:** none. **Production readiness:** not claimed; no environment beyond local development exists.
**Waiting for:** the owner's Master Construction Directive, a decision on the default branch and branch protection (OD-9), and open decisions OD-1…OD-5 (`docs/DECISIONS.md`).
**Branch:** `claude/model-opus-70bb9x`. Because the repository was empty, the first push made it the **default branch**; no `main` branch exists and no PR was opened.

## What exists

| Area                                                                                                      | State                  | Evidence                                                                 |
| --------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------ |
| Specifications preserved, checksummed, analysed                                                           | done                   | `docs/specifications/` (+ `README.md` with inconsistencies I-1…I-8)      |
| Capability inventory                                                                                      | done                   | `docs/CAPABILITIES.md`                                                   |
| Claude Code configuration: `CLAUDE.md`, `AGENTS.md`, settings, 9 agents, 6 skills, 6 rules, 2 guard hooks | done, verified loading | `docs/TEST_REPORT.md`                                                    |
| Toolchain: pnpm workspace, TS 6.0.3, ESLint 10, Prettier, Vitest 5                                        | done                   | `pnpm run verify` PASSED                                                 |
| `packages/config`: fail-fast typed config                                                                 | done                   | 15 unit tests                                                            |
| Database foundation: role model, bootstrap, first migration (`app` schema, workspace-context function)    | done                   | 10 integration tests + mutation test                                     |
| CI: quality, integration, security jobs; Dependabot; CODEOWNERS                                           | running on GitHub      | first run FAILED (TLS default), fixed; run 48325517501 PASSED all 3 jobs |
| OSS and model registry (102 repos, 23 models)                                                             | done, with stated gaps | `docs/INTEGRATIONS.md`, `docs/research/`                                 |
| Architecture summary, ADRs, backlog, security, handoff                                                    | done                   | `docs/`                                                                  |

## Gate summary (2026-12-09)

PASSED: install, format, lint, typecheck, unit (82), hook self-test (74), migrations, integration (10), gitleaks, pnpm audit, actionlint (without shellcheck), spec checksums, config loading. GitHub CI: PASSED after one fix (run 48325517501). NOT RUN: browser E2E, SAST, SBOM. BLOCKED: Docker Compose (no daemon), image digest pin (Docker Hub unreachable). Details in `docs/TEST_REPORT.md`.

## Known limitations

- GitHub REST metadata (archived flags, releases, advisories) for third-party repositories could not be collected (403 outside session scope).
- gitleaks and actionlint live in this session's `~/go/bin` only (BL-INF-05).
- The guard hooks and settings are defense in depth. Branch protection is the real control and is not configured: no `main` branch exists yet, and GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403). Until the owner resolves OD-9, nothing server-side prevents a direct or force push.
- The security-critical F0 config (hooks, settings, DB roles, CI) was written by one session and has **not** had an independent review yet (BL-SEC-02).

## Next milestone

F1 Foundation, after the directive: query-layer spike → tenancy + identity + authorization + audit → receipts/outbox/worker → Fastify API skeleton. Exit gate (directive §27): isolation and authorization pass negative tests.
