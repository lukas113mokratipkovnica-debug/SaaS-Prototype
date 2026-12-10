# Database role bootstrap

Run once per database cluster by `pnpm run db:bootstrap` (script: `scripts/db-bootstrap.mjs`),
connected as a cluster administrator via `DATABASE_ADMIN_URL`. Local development and CI only.
It is idempotent: re-running it re-asserts role attributes and sets the passwords from the URLs.

| Role           | Login | Owns                                             | Attributes                                                    | Used by                                |
| -------------- | ----- | ------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------- |
| `app_migrator` | yes   | the application database and every schema object | NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, NOCREATEDB            | `pnpm run db:migrate` only             |
| `app_runtime`  | yes   | nothing                                          | NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, NOCREATEDB, NOINHERIT | API, integration tests                 |
| `app_worker`   | yes   | nothing                                          | NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, NOCREATEDB, NOINHERIT | worker (outbox dispatch), worker tests |

Safety checks in the script:

- Runs only with `APP_ENV=local|test|ci`, and only when `DATABASE_ADMIN_URL` points to a loopback host or a local socket.
- Reads every URL with node-postgres' own parser and refuses query parameters other than `sslmode`,
  `application_name` and `connect_timeout`, so `?user=` cannot change the role that is checked.
- Each URL must use its exact role name, all URLs must name the same database, and that database must not be
  `postgres`, `template0` or `template1`.
- Passwords (at least 16 printable ASCII characters) are sent as SCRAM-SHA-256 verifiers computed by the
  script, never as plaintext SQL, so they cannot appear in server logs or `pg_stat_statements`.
- Per-role and per-database role settings are reset (`RESET ALL`); any membership between the application
  roles and another role aborts the run for a human to inspect.
- `CONNECT` and `TEMPORARY` on `postgres` and `template1` are revoked from `PUBLIC` in the local cluster.

Why roles are not in migrations: roles are cluster-wide objects with credentials; migrations are
per-database, versioned and run by the migrator, which must not be able to create roles.

Production: roles and credentials are provisioned by the platform's secret manager / IaC, never by this
script.
