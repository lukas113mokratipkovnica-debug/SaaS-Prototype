# Database role bootstrap

Run once per database cluster by `pnpm run db:bootstrap` (script: `scripts/db-bootstrap.mjs`),
connected as a cluster administrator via `DATABASE_ADMIN_URL` (local development only).
It is idempotent: re-running it re-asserts role attributes and rotates passwords to the values in `.env`.

| Role           | Login | Owns                                             | Attributes                                                    | Used by                        |
| -------------- | ----- | ------------------------------------------------ | ------------------------------------------------------------- | ------------------------------ |
| `app_migrator` | yes   | the application database and every schema object | NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, NOCREATEDB            | `pnpm run db:migrate` only     |
| `app_runtime`  | yes   | nothing                                          | NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, NOCREATEDB, NOINHERIT | API, worker, integration tests |

Why roles are not in migrations: roles are cluster-wide objects with credentials; migrations are
per-database, versioned and run by the migrator, which must not be able to create roles.

Production: roles and credentials are provisioned by the platform's secret manager / IaC, never by this
script. The script refuses to run when `APP_ENV` is `staging` or `production`.
