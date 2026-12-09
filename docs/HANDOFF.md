# Handoff

Read this and `docs/PROJECT_STATUS.md` at the start of every session.

## Where things stand

Last update: 2026-12-09 (F5 supervision work in progress). **Read "Current state" in `docs/PROJECT_STATUS.md` first**: it supersedes older branch heads below.

- **Next for this line (F1–F4):** wait for the independent re-review of the fixes `a6d0607..4bcefc7`; fix what it finds; then fast-forward `push` to `dev` (FI-0039/FI-0041). Open items: S6, S8, F-8, F-11 (Founder decisions or the retention job), F2 slices 6–7, F3/F4 UI.
- **F5 now lives on `dev` (Founder: work happens only on `dev`):** `origin/f5` was merged in (`94a363f`), third-party credits were removed (`8cf0ba0`, FI-0048) and the research tooling was removed (`6a5f661`; inventory in `docs/RESEARCH_CODE_INVENTORY.md`). The branches `f5`–`f8` received credit-removal commits only; nothing else is done there.
- **F5 supervision upgrade (work in progress, saved on the working branch, not yet on `dev`):**
  - migration `20270110010000_f5_supervision.sql`: worker resource pressure, append-only `worker_probes` and `capacity_samples` (worker role only, forced RLS), transitions-by-actor index; applied to the local database;
  - `core/durable-tasks/src/supervisor.ts`: signal collection per worker (a missing metric is marked unavailable, never counted as good), recovery probes, SLA report, queue-age incidents, capacity samples (`gpu_utilization` always unmeasured), `superviseOnce`;
  - `health.ts`: weighted score that leaves out unavailable metrics; heartbeat stores pressure;
  - `apps/worker/src/tasks.ts`: the durable task worker loop (claim, heartbeat, abort on lost lease or cancel, settle, drain on shutdown, probes while in therapy) and `runSupervisor`; `main.ts` runs the supervisor next to the outbox worker; config `WORKER_ZONE`;
  - tests `tests/integration/f5/supervisor.test.ts`: 9/9 PASSED three times in a row (`pnpm exec vitest run --project integration tests/integration/f5/supervisor.test.ts`, exit 0).
  - **Gates NOT RUN on the final tree:** the full `pnpm run verify` failed only on Prettier formatting (fixed afterwards, not re-run); the full `pnpm run test:integration` was stopped by the Founder before it finished. Run both first, then fast-forward `dev`.
  - **Still to do for Phase 05:** failover across zones, agent (F4) health and quarantine of agent profiles, credential Policy Enforcer, versioned runbooks, fleet/workspace status and incident webhook routes, Module SDK health contract, failure-injection evidence table with RTO/RPO, status docs, an independent `security-auditor` review; record the new Founder instructions (FI-0048 provenance rule, dev-only rule, Phase 05 directive) in the registry on `claude/coordination`.
- **Database for tests:** the shared local database has all migrations through F4 applied (`pnpm run db:migrate`). Provisioning tests that need a suspended subscription cannot run as an application role; the R3 path was checked once through `psql` as the `postgres` OS user.

Follow the Project Synchronization Protocol (`docs/coordination/PROTOCOL.md`) before anything else: fetch, compare the active branch with `main`, then read this file from the newest branch.

- **Assembly first (permanent; Amendment V2.3, FI-0030, FI-0031, FI-0032, ADR-0021):** check the repository, `docs/INTEGRATIONS.md` and upstream before building; never copy third-party code and keep no third-party credits (FI-0048, provenance rule): read upstream for ideas, implement independently; keep frameworks, parsers, drivers and cryptography as pinned dependencies. Every direct dependency must have a row in `docs/INTEGRATIONS.md`: run `pnpm run check:deps` (also in `pnpm run verify`). The product never names upstream components (FI-0031). Rules: `.claude/rules/assembly-first.md`.
- **English only (CRITICAL, permanent; Amendment V2.2, FD-0015, ADR-0019):** English is the only application language; `en` is the only locale (`SUPPORTED_LOCALES` in `@saas/contracts`). Rules: `.claude/rules/english-only.md`. Run `pnpm run check:language` after changing text (also part of `pnpm run verify`). Applied on `dev` (`1ea77aa`), `project-dev-1` (`8fba2f5`) and `project-dev-2` (`da0157d`). Stored business data is never deleted or translated; F4 migration `20270108230000` checks only inserts and locale changes. Reports to the Founder stay in Croatian (FI-0025).
- **Task registry (read first):** `docs/coordination/founder-commands/` on branch `claude/coordination` (ADR-0018, `docs/coordination/PROTOCOL.md` §9). Registry edits happen only on that branch; merge it into the development branch.
- **Branch model (FI-0019, `docs/coordination/PROTOCOL.md` §2a):**
  - `dev` is the active development branch. All coding happens there. It was created from `claude/f1-api-179683475822890` at `d5b038c`.
  - `push` is the release candidate, which the Founder may put on `main`. It is at `778220f` (F1 API plus all review fixes, promoted 2026-12-09). Claude Code moves it forward only by fast-forward from `dev`, after all gates pass and an independent review.
  - `project-dev-1` (F3) is Claude Code's again (FI-0022, TASK-0022): HTTP routes for Workflows A and B exist (not mounted until F2 provides entitlements). `project-dev-2` (F4) is paused by the Founder (CL-0020); Claude Code only made its language lines English (CL-0023). Both reach `push` only through `dev`.
  - F4 integration tests use a separate local database (`saas_f4`), so F4 migrations do not reach the shared `saas_dev` used by `dev` and `project-dev-1`. Create it as the `postgres` system user (peer auth): `CREATE DATABASE saas_f4 OWNER app_migrator`, `REVOKE ALL ... FROM PUBLIC`, `GRANT CONNECT ... TO app_migrator, app_runtime, app_worker`; then `db:migrate` with the URLs pointing at `saas_f4`.
  - Never push to `main`.
- **Approved state (`main`):** F0 foundation and fixes (PR #2), Amendment V2.1 and Git governance (PR #1), and the F1 schema, core libraries and Synchronization Protocol (PR #3, merged 2026-12-09T16:42:41Z). The independent security review of that work is still open (TASK-0010).
- **Phase:** Amendment Phase 01, i.e. F0 + F1. **F1 implementation is complete and independently reviewed** (four `security-auditor` runs; nothing above Info open). Verdict: **ready for human review** on `push` (`778220f`); the Founder decides on `main`.
  - Done: F1 schema; `packages/db`, `packages/contracts`; all `core/*`; `apps/api` (OIDC login, sessions, CSRF, rate limits, F1 routes, module host); `apps/worker`; `apps/dev-idp`; `scripts/db-fixtures.mjs`; F1 threat model (`docs/SECURITY.md`); CI with a build and start smoke step (run 48358784903 green).
  - Missing: traceability matrix and full risk register (TASK-0012).
- **Test setup:** Vitest's node environment needs the `source` export condition in `ssr.resolve.conditions` (see `vitest.config.ts`). Without it, tests silently import a stale `dist/` build. Fixed 2026-12-09.
- **ADR numbering:** main's ADR-0011 (modules) and ADR-0012 (Git) are kept. The F1 ADRs are **ADR-0013** (tenancy context), **ADR-0014** (identity/OIDC/MFA), **ADR-0015** (authorization) and **ADR-0016** (outbox/receipts/worker). **ADR-0017** is the synchronization protocol.
- **Superseded branches:** `claude/f1-api-179683475822890` (continued as `dev`), `claude/model-opus-70bb9x` (PR #2 merged) and `claude/f1-core-17968332289400` (PR #3 merged; deleted by the Founder, then re-created by a Claude Code push with content that is now on the active branch). Force-pushing is forbidden, so work moved to a new branch. Do not continue on the old ones. Deleting them is the Founder's call.
- **Open blockers:** see `docs/PROJECT_STATUS.md` → Blockers. Main points:
  - four independent security reviews ran on the F1 API and its fixes; nothing above Info is open (`docs/SECURITY.md`);
  - real MFA is BLOCKED on OD-3;
  - branch protection is BLOCKED on OD-9;
  - any older local `.env` is stale.

## Set up a development machine

Prerequisites: Node 22.12+ (22.23.5 in `.node-version`), pnpm 10.28.0 (`corepack enable` or a standalone install), PostgreSQL 16 (Docker or a local server).

```bash
pnpm install --frozen-lockfile
cp .env.example .env            # then fill in values locally; never commit .env
chmod 600 .env
openssl rand -hex 24            # run once per password: runtime, worker, migrator, admin/POSTGRES_PASSWORD
```

`.env` values for local use (formats are in `.env.example`): `APP_ENV=local`, `NODE_ENV=development`, `LOG_LEVEL=info`, `API_PORT=3000`, and the four database URLs (`DATABASE_URL` runtime, `DATABASE_WORKER_URL` worker, `DATABASE_MIGRATION_URL` migrator, `DATABASE_ADMIN_URL` admin) with **different** random passwords. `APP_ENV` has no default and must be set. Each URL must use its exact role (`app_runtime`, `app_worker`, `app_migrator`); `packages/config` and `db:bootstrap` refuse anything else, including `?user=` or `?host=` overrides.

### Database — option A: Docker Compose (developer machines, CI uses an equivalent service container)

```bash
docker compose -f infra/compose/compose.yaml --env-file .env up -d
```

`DATABASE_ADMIN_URL` then uses user `postgres` with `POSTGRES_PASSWORD`. The container has no TLS, so append `?sslmode=disable` to all local URLs (dbmate defaults to `sslmode=require`).

### Database — option B: local PostgreSQL 16 (used in the cloud session, where the Docker daemon is not running)

```bash
pg_ctlcluster 16 main start
# either set the postgres superuser password to the value in DATABASE_ADMIN_URL (as the OS postgres user, via psql \password),
# or use peer authentication over the socket: DATABASE_ADMIN_URL=postgres://postgres@%2Fvar%2Frun%2Fpostgresql/postgres
# and run the bootstrap as the OS postgres user: runuser -u postgres -- "$(command -v node)" scripts/db-bootstrap.mjs
```

### Then

```bash
pnpm run db:bootstrap      # creates app_migrator / app_runtime / app_worker and the database (idempotent; local/test/ci only)
pnpm run db:migrate        # applies database/migrations as app_migrator
pnpm run db:status         # expect: Applied 2, Pending 0
pnpm run verify            # format, lint, typecheck, unit tests, hook self-test
pnpm run test:integration  # database, core libraries, HTTP API, OIDC flow, worker (91 tests)
pnpm run build && pnpm run db:fixtures   # two synthetic orgs (local/test only, idempotent)
```

Run the stack locally (three terminals; values in `.env`, see `.env.example`: `API_PUBLIC_ORIGIN=http://127.0.0.1:3000`, `WEB_ORIGIN`, `OIDC_ISSUER=http://127.0.0.1:4000`, `OIDC_CLIENT_ID=saas-local`):

```bash
node apps/dev-idp/dist/main.js   # loopback dev IdP; sign in as alpha-owner, alpha-operator, beta-owner or platform-admin
node apps/api/dist/server.js     # then open http://127.0.0.1:3000/v1/auth/login
node apps/worker/dist/main.js    # outbox dispatcher as app_worker
```

The scripts and the integration test load `.env` themselves (`process.loadEnvFile`). Agents must not `source`, `cat`, or print `.env`; the guard hook blocks it. A cloud session without access to the owner's `.env` generates throwaway local URLs in its scratchpad and exports them for the command (variables already set are not overridden by `.env`). Re-running `db:bootstrap` with them changes the local role passwords, so an older local `.env` must be refilled from `.env.example`.

Reset local data only: stop the database and remove the local volume or cluster. This deletes all local data and is never done against a shared database.

## Cloud session specifics (this environment)

- Docker daemon not available → option B. GPU absent → no local model weights.
- `api.github.com` metadata for third-party repositories is blocked (403); the research collector uses git and raw files instead.
- Headless `claude -p` in an untrusted workspace ignores `permissions.allow`; deny rules and hooks still apply.
- gitleaks and actionlint were installed with `go install` into `~/go/bin` for this session only. The environment setup script does not install them yet (BL-INF-05).

## Next steps (in order)

1. **Founder:**
   - review the F1 work on the active branch when the exit gate is reported;
   - answer OD-1, OD-2, OD-3 and OD-5…OD-9 in `docs/DECISIONS.md`; OD-3 (identity provider) unblocks real MFA, and OD-9 is branch protection;
   - refill any local `.env` from `.env.example`.
2. **Review of the fourth-review fixes on `dev` (`3b58eae`):** Info-level fixes only; promote to `push` after CI is green and an independent look (§2a).
3. **F3 on `project-dev-1` (Claude Code, FI-0022):** `/v1` route adapters for Workflow A and B in `apps/api/src/business.ts` (contracts in `packages/contracts/src/business.ts`, `DomainError` mapped in `errors.ts`). Not mounted in `server.ts`: there is no entitlement adapter until F2 (BLOCKED for deployed use).
4. **F0 remainder:** the traceability matrix (BL-F0-01) and the full risk register (BL-F0-02).
5. **Phase 02 / F2, in progress on `dev` (FI-0028, TASK-0013):** slice 1, the Module SDK (`packages/module-sdk`, guide `docs/guides/module-sdk.md`), is done; next is slice 2 (registry database, `registry:sync` pipeline as `app_migrator`, dependency resolver), then slices 3–7 from `docs/plans/f2/PLAN.md` with its reuse assessment. Run `/architecture-review` before starting and `/security-audit` before each slice is merged.

## Synchronization log

| Date       | Branch                                                 | Commits                                                        | Gates (this session)                                                                                                    | Note                                                                                             |
| ---------- | ------------------------------------------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 2026-12-09 | `claude/f1-core-17968332289400`                        | `7c2009c`, `19e1f51`, `630ac6e`, protocol commit               | verify PASSED (unit 229, hooks 190); integration 39/39 PASSED                                                           | F1 work moved onto `main`; ADRs renumbered; Synchronization Protocol integrated (ADR-0017)       |
| 2026-12-09 | `claude/f1-core-17968332289400`                        | tenancy milestone commit                                       | verify PASSED (unit 229, hooks 190); integration 63/63 PASSED; gitleaks, pnpm audit PASSED                              | `core/tenancy`; idempotency serialized per key; Vitest source-condition fix                      |
| 2026-12-09 | `claude/coordination`, `claude/f1-core-17968332289400` | `bbdb9fd`, `d5f4ba9`, protocol commit                          | verify PASSED; spec checksums 7/7 OK; gitleaks clean                                                                    | Founder Command Center registry (ADR-0018)                                                       |
| 2026-12-09 | `claude/f1-api-179683475822890`                        | registry merge, protocol commit (cherry-picked), status update | verify PASSED                                                                                                           | PR #3 merged by the Founder; work moved to a fresh branch from `95ed049`                         |
| 2026-12-09 | `claude/f1-api-179683475822890`                        | `21a4c8c`, `adc7cc4`, docs commit                              | verify PASSED (unit 235, hooks 190); integration 91/91 PASSED; build, fixtures, start PASSED; CI run 48358784903 PASSED | F1 API, dev IdP, worker, fixtures, module host, threat model; verdict NOT READY (review pending) |
