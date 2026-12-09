# Handoff

Read this and `docs/PROJECT_STATUS.md` at the start of every session.

## Where things stand

F0 bootstrap is complete on branch `claude/model-opus-70bb9x`. **Architecture Amendment V2.1 is the controlling requirement for modules** (ADR-0011): the catalog is open-ended, the 60 directive modules are `proposed` seed entries in `docs/product/module-catalog.md`, and the phases follow `docs/ARCHITECTURE.md` §8. Git governance follows ADR-0012: `main` is the Founder's; work on a development branch and open a PR. The amendment integration lives on `claude/project-thread-d5tggk`. The repository contains the engineering foundation only: toolchain, Claude Code configuration, database role and RLS foundation, CI, research registry, and docs. **No product code exists. Do not start platform construction until the owner issues the Master Construction Directive.**

## Set up a development machine

Prerequisites: Node 22.12+ (22.23.5 in `.node-version`), pnpm 10.28.0 (`corepack enable` or a standalone install), PostgreSQL 16 (Docker or a local server).

```bash
pnpm install --frozen-lockfile
cp .env.example .env            # then fill in values locally; never commit .env
chmod 600 .env
openssl rand -hex 24            # run once per password: runtime, worker, migrator, admin/POSTGRES_PASSWORD
```

`.env` values for local use (formats are in `.env.example`): `APP_ENV=local`, `NODE_ENV=development`, `LOG_LEVEL=info`, `API_PORT=3000`, and the four database URLs (runtime, worker, migrator, admin) with **different** random passwords. `APP_ENV` has no default and must be set. Each URL must use its exact role (`app_runtime`, `app_worker`, `app_migrator`); `packages/config` and `db:bootstrap` refuse anything else, including `?user=` or `?host=` overrides.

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
pnpm run db:status         # expect: Applied 1, Pending 0
pnpm run verify            # format, lint, typecheck, unit tests, hook self-test
pnpm run test:integration  # database security foundation (runtime and worker roles)
```

The scripts and the integration test load `.env` themselves (`process.loadEnvFile`). Agents must not `source`, `cat`, or print `.env`; the guard hook blocks it. A cloud session without access to the owner's `.env` generates throwaway local URLs in its scratchpad and exports them for the command (variables already set are not overridden by `.env`). Re-running `db:bootstrap` with them changes the local role passwords, so an older local `.env` must be refilled from `.env.example`.

Reset local data only: stop the database and remove the local volume or cluster. This deletes all local data and is never done against a shared database.

## Cloud session specifics (this environment)

- Docker daemon not available → option B. GPU absent → no local model weights.
- `api.github.com` metadata for third-party repositories is blocked (403); the research collector uses git and raw files instead.
- Headless `claude -p` in an untrusted workspace ignores `permissions.allow`; deny rules and hooks still apply.
- gitleaks and actionlint were installed with `go install` into `~/go/bin` for this session only. The environment setup script does not install them yet (BL-INF-05).

## Next steps (in order, once the directive arrives)

1. Owner: `main` exists; make it the default branch (today the default is `claude/model-opus-70bb9x`) and integrate the amendment PR; enable branch protection or rulesets (needs GitHub Pro or a public repository) on `main` with required checks `quality`, `integration`, `security` (OD-9), and answer OD-1…OD-5 in `docs/DECISIONS.md`.
2. F0 remainder: specification traceability matrix (BL-F0-01) and the full-field risk register (BL-F0-02).
3. F1 Foundation, in this order: query-layer spike (ADR-0004) → identity/tenancy/membership tables with RLS + cross-tenant negative tests → policy/authorization → audit log → action receipts + outbox + worker → Fastify API skeleton with OpenAPI and health probes.
4. Phase 02 / F2: Universal Module Engine and Module SDK (BL-MOD-01…10) before any business module; prove them with representative modules and a cross-industry workspace. Run `/architecture-review` before starting and `/security-audit` before merging each slice.
