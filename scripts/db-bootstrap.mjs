#!/usr/bin/env node
// Create or re-assert the least-privilege database roles and the application database.
// Local development and CI only. See database/bootstrap/roles.sql.md.
import pg from 'pg';

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile('.env');
  } catch {
    // .env is optional in CI, where variables come from the job environment.
  }
}

const env = process.env;
if (['staging', 'production'].includes(env.APP_ENV ?? '')) {
  console.error(
    'db:bootstrap refuses to run in staging/production. Provision roles through IaC and the secret manager.',
  );
  process.exit(1);
}

const required = ['DATABASE_ADMIN_URL', 'DATABASE_URL', 'DATABASE_MIGRATION_URL'];
const missing = required.filter((name) => !env[name]);
if (missing.length > 0) {
  console.error(`db:bootstrap: missing ${missing.join(', ')} (see .env.example).`);
  process.exit(1);
}

const runtime = new URL(env.DATABASE_URL);
const migrator = new URL(env.DATABASE_MIGRATION_URL);
const dbName = decodeURIComponent(runtime.pathname.slice(1));
const roles = [
  { name: decodeURIComponent(migrator.username), password: decodeURIComponent(migrator.password), extra: 'INHERIT' },
  { name: decodeURIComponent(runtime.username), password: decodeURIComponent(runtime.password), extra: 'NOINHERIT' },
];
if (dbName === '' || dbName !== decodeURIComponent(migrator.pathname.slice(1))) {
  console.error('db:bootstrap: DATABASE_URL and DATABASE_MIGRATION_URL must name the same, non-empty database.');
  process.exit(1);
}
// Migrations grant privileges to these exact role names.
const EXPECTED = ['app_migrator', 'app_runtime'];
for (const [i, role] of roles.entries()) {
  if (role.name !== EXPECTED[i] || role.password.length < 16) {
    console.error(`db:bootstrap: expected role ${EXPECTED[i]} with a password of at least 16 characters.`);
    process.exit(1);
  }
}

const admin = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL });
await admin.connect();
try {
  for (const role of roles) {
    const ident = admin.escapeIdentifier(role.name);
    const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role.name]);
    const verb = exists.rowCount === 0 ? 'CREATE' : 'ALTER';
    await admin.query(
      `${verb} ROLE ${ident} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION ${role.extra} PASSWORD ${admin.escapeLiteral(role.password)}`,
    );
    console.log(`role ${role.name}: ${verb === 'CREATE' ? 'created' : 'verified'}`);
  }

  const [migratorRole, runtimeRole] = roles.map((r) => admin.escapeIdentifier(r.name));
  const db = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (db.rowCount === 0) {
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(dbName)} OWNER ${migratorRole}`);
    console.log(`database ${dbName}: created (owner ${roles[0].name})`);
  } else {
    await admin.query(`ALTER DATABASE ${admin.escapeIdentifier(dbName)} OWNER TO ${migratorRole}`);
    console.log(`database ${dbName}: verified (owner ${roles[0].name})`);
  }
  await admin.query(`REVOKE ALL ON DATABASE ${admin.escapeIdentifier(dbName)} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${admin.escapeIdentifier(dbName)} TO ${migratorRole}, ${runtimeRole}`);
} finally {
  await admin.end();
}
console.log('db:bootstrap complete');
