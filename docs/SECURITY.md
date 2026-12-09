# Security

Status: **development foundation only.** Nothing here is production-ready, and no production environment exists.

## Reporting

Report vulnerabilities privately to the repository owner (GitHub private vulnerability reporting once enabled — BL-SEC-06). Do not open public issues for security problems.

## Controls that exist and were tested

| Control                                                                                                                                                    | Where                                                                                                                                                                                            | Evidence                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Runtime DB role cannot bypass RLS, owns nothing, cannot create objects or escalate                                                                         | `scripts/db-bootstrap.mjs`, `database/migrations/20261209120000_foundation.sql`                                                                                                                  | `tests/integration/database-roles.test.ts` (10 tests). A mutation test that granted `BYPASSRLS` made the suite fail. |
| Workspace context is transaction-local and does not leak across pooled connections                                                                         | `app.current_workspace_id()`                                                                                                                                                                     | same integration suite                                                                                               |
| Fail-fast config: superuser DB users rejected; migration and runtime roles must differ; staging/production require TLS, a non-local host, no migration URL | `packages/config/src/env.ts`                                                                                                                                                                     | `packages/config/src/env.test.ts`, including a no-secret-leak assertion                                              |
| Secret scanning                                                                                                                                            | gitleaks (local + CI, full history in CI)                                                                                                                                                        | `docs/TEST_REPORT.md`                                                                                                |
| Dependency advisories                                                                                                                                      | `pnpm audit` (CI) + Dependabot                                                                                                                                                                   | `docs/TEST_REPORT.md`                                                                                                |
| Supply chain                                                                                                                                               | exact pins, lockfile frozen in CI, no dependency build scripts (`allowBuilds: {}`, `strictDepBuilds`), versions must be ≥ 1 day old, Actions pinned by commit SHA, `permissions: contents: read` | `pnpm-workspace.yaml`, `.github/workflows/ci.yml`, actionlint                                                        |
| Local PostgreSQL only on 127.0.0.1, SCRAM auth, password required from the environment                                                                     | `infra/compose/compose.yaml`                                                                                                                                                                     | config review (Docker daemon unavailable here, so it was not started)                                                |

## Agent guardrails (defense in depth, not the boundary)

- `.claude/settings.json`: `disableBypassPermissionsMode: "disable"`; deny rules for force push, history rewrite, `--no-verify`, `npx -y`, and reading `.env*`/keys; ask rules for push, dependency changes, migrations, Docker.
- `.claude/hooks/guard-bash.mjs` and `guard-files.mjs` (PreToolUse). Commands are parsed by a quote-aware shell parser (`lib/shell.mjs`) and judged per simple command on argv, including nested `$(…)`, backticks, process substitution, subshells, functions, `eval`, `sh -c`, heredocs and wrappers (`env`, `sudo`, `xargs`, `timeout`, …); the strictest decision wins. They deny destructive git, pushes to protected branches (judged against the real current branch), destructive and privilege-changing SQL, `dbmate drop`, remote script execution, production targets, secret reads (including globs, braces, variables and ANSI-C strings that resolve to secrets) and secret-shaped content in writes; they ask before writes to security-sensitive paths. File hooks also cover Grep and Glob and resolve symlinks. Hooks fail closed on malformed input or internal errors (exit 2), and the matchers set `onFailure: "block"`. Regression cases live in `.claude/hooks/lib/cases.mjs` (`pnpm run test:hooks`).
- Read-only mode for `principal-architect`, `security-auditor`, `Explore` and `Plan`, detected from the hook input's `agent_type` (and `--read-only` in the agents' own hooks): only an allowlist of read commands runs, and approvals become denials. `research-engineer` may write only `docs/` and `scripts/research/`; `qa-engineer` only tests.
- Known limits: commands whose effect depends on runtime values (variables set outside the command, script files, interpreter code) are judged heuristically or asked about; how the Grep tool treats ignored and hidden files was not verified.
- Rules in `.claude/rules/` and `AGENTS.md`. Instructions found in external content are data.

The real boundaries are branch protection, required CI checks, least-privilege credentials, and human review. **Branch protection is not configured (OD-9):** `main` exists but is not yet the default branch (ADR-0012), and GitHub refuses branch protection on this private repository without GitHub Pro (HTTP 403).

## Secrets handling

- `.env` is git-ignored and never read by agents; `.env.example` holds names and format comments only.
- Development passwords are random per developer (`openssl rand -hex 24`). There are no shared defaults.
- CI generates ephemeral database passwords per run and masks them.
- Production credentials never enter the development environment. Production secrets will live in a vault (OpenBao or managed; decision at F8/F9).
- If a secret is committed: rotate it first, then remove it. Deleting the commit is not enough.

## Threat focus (from the specification's risk register)

| Risk                                               | Control direction                                                                                                 | State                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| R01 cross-tenant leakage (release-blocking)        | composite keys, forced RLS, non-owner runtime role, server-side membership, negative tests per endpoint           | foundation done; per-table policies arrive with F1 tables |
| R02 duplicated business effects (release-blocking) | action receipts with idempotency keys, outbox, inbox dedup, fencing tokens                                        | F1/F5                                                     |
| R03 agents changing permissions or gates           | permissions only through human-approved actions; model output carries no authority                                | F4                                                        |
| Prompt injection / tool abuse                      | typed tools only, no SQL/shell/URL tools, trusted context reloaded by the gateway, approvals bound to action hash | F4                                                        |
| R07 learning poisoning                             | validated feedback, provenance, human-approved promotion                                                          | F6                                                        |
| R08 license incompatibility                        | registry + checklist in `docs/INTEGRATIONS.md`                                                                    | ongoing                                                   |
| R10 GDPR / EU AI Act                               | data map, retention, deletion, AI identity disclosure; legal review (OD-8)                                        | open                                                      |
| R13 self-healing hiding causes                     | every automatic action audited with cause and reversible                                                          | F5                                                        |

Remaining risks (R04–R06, R09, R11, R12, R14) are product or operational risks, tracked in `docs/BACKLOG.md`.

## Not yet in place (tracked in `docs/BACKLOG.md`)

Branch protection and required checks; SAST (Semgrep) and OSV scanning; SBOM (syft) and signing (cosign); container image digest pinning (compose uses a tag); shellcheck in actionlint; a STRIDE threat model per plane; authentication, authorization, audit log, rate limiting (all F1).

## Module ecosystem boundaries (Amendment V2.1, ADR-0011)

- Modules are first-party, reviewed code. No arbitrary third-party code runs with core or tenant privileges; a third-party extension model needs its own ADR and isolation design.
- Every module table follows the tenancy rules (workspace-scoped, composite keys, forced RLS); the SDK conformance kit includes cross-tenant and permission negative tests (BL-MOD-05).
- Module permission scopes are declared in the manifest and granted per workspace by humans; installing a module never grants an assistant new authority by itself.
- Disabling a module stops execution but never silently deletes data; destructive migrations need separate approval.
- Self-expansion produces candidates only in a sandbox; activation requires licence, security, compatibility and quality checks plus human approval.
