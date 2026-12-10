#!/usr/bin/env node
// Create or re-assert the least-privilege database roles and the application database.
// Local development and CI only. See database/bootstrap/roles.sql.md.
//
// Safety rules:
// - Runs only with APP_ENV=local|test|ci and an administrator URL on a loopback host or socket.
// - URLs are read with node-postgres' own parser, so the checked role is the role that connects.
// - Passwords are sent as SCRAM-SHA-256 verifiers computed here, never as plaintext SQL literals,
//   so they cannot appear in server logs or pg_stat_statements.
// - Role settings and memberships are re-asserted: per-role settings are reset and any unexpected
//   role membership aborts the run for a human to inspect.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import pg from 'pg';

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile('.env');
  } catch {
    // .env is optional in CI, where variables come from the job environment.
  }
}

function fail(message) {
  console.error(`db:bootstrap: ${message}`);
  process.exit(1);
}

const env = process.env;
if (!['local', 'test', 'ci'].includes(env.APP_ENV ?? '')) {
  fail('APP_ENV must be local, test or ci. Deployed roles are provisioned through IaC and the secret manager.');
}

const ROLE_VARIABLES = [
  { variable: 'DATABASE_MIGRATION_URL', role: 'app_migrator', inherit: 'INHERIT' },
  { variable: 'DATABASE_URL', role: 'app_runtime', inherit: 'NOINHERIT' },
  { variable: 'DATABASE_WORKER_URL', role: 'app_worker', inherit: 'NOINHERIT' },
];
const ALLOWED_QUERY_KEYS = new Set(['sslmode', 'application_name', 'connect_timeout']);
const RESERVED_DATABASES = new Set(['postgres', 'template0', 'template1']);
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i;

const missing = ['DATABASE_ADMIN_URL', ...ROLE_VARIABLES.map((r) => r.variable)].filter((name) => !env[name]);
if (missing.length > 0) fail(`missing ${missing.join(', ')} (see .env.example).`);

/** Read a URL the way node-postgres will; refuse query keys that could change its meaning. */
function readUrl(variable) {
  const value = env[variable] ?? '';
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${variable} is not a valid URL.`);
  }
  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key)) fail(`${variable}: query parameter "${key}" is not allowed.`);
  }
  const client = new pg.Client({ connectionString: value });
  if (client.user !== decodeURIComponent(url.username)) fail(`${variable}: user name is ambiguous.`);
  return {
    user: client.user ?? '',
    password: client.password ?? '',
    host: client.host ?? '',
    database: client.database ?? '',
  };
}

const admin = readUrl('DATABASE_ADMIN_URL');
if (!(LOOPBACK.test(admin.host) || admin.host.startsWith('/'))) {
  fail('DATABASE_ADMIN_URL must point to a loopback host or a local socket.');
}

const roles = ROLE_VARIABLES.map((spec) => ({ ...spec, ...readUrl(spec.variable) }));
const dbName = roles[0].database;
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(dbName) || RESERVED_DATABASES.has(dbName)) {
  fail('the application database must be a lower-case identifier and not a system database.');
}
for (const role of roles) {
  if (role.user !== role.role) fail(`${role.variable} must connect as ${role.role}.`);
  if (role.database !== dbName) fail('all database URLs must name the same database.');
  if (!/^[\x21-\x7e]{16,}$/.test(role.password)) {
    fail(`${role.variable}: password must be at least 16 printable ASCII characters without spaces.`);
  }
}

/** SCRAM-SHA-256 verifier in PostgreSQL's stored format (RFC 5802/7677; ASCII passwords need no SASLprep). */
function scramVerifier(password, iterations = 4096) {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

const client = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL });
await client.connect();
try {
  const names = roles.map((r) => r.role);
  const memberships = await client.query(
    `SELECT r.rolname AS role, m.rolname AS member
       FROM pg_auth_members am
       JOIN pg_roles r ON r.oid = am.roleid
       JOIN pg_roles m ON m.oid = am.member
      WHERE r.rolname = ANY($1) OR m.rolname = ANY($1)`,
    [names],
  );
  if (memberships.rowCount > 0) {
    const pairs = memberships.rows.map((row) => `${row.member} -> ${row.role}`).join(', ');
    fail(
      `unexpected role memberships (${pairs}). Inspect and revoke them manually; the application roles are standalone.`,
    );
  }

  for (const role of roles) {
    const ident = client.escapeIdentifier(role.role);
    const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role.role]);
    const verb = exists.rowCount === 0 ? 'CREATE' : 'ALTER';
    await client.query(
      `${verb} ROLE ${ident} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION ${role.inherit} ` +
        `CONNECTION LIMIT -1 VALID UNTIL 'infinity' PASSWORD ${client.escapeLiteral(scramVerifier(role.password))}`,
    );
    await client.query(`ALTER ROLE ${ident} RESET ALL`);
    console.log(`role ${role.role}: ${verb === 'CREATE' ? 'created' : 're-asserted'}`);
  }

  const dbIdent = client.escapeIdentifier(dbName);
  const [migrator, runtime, worker] = roles.map((r) => client.escapeIdentifier(r.role));
  const db = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (db.rowCount === 0) {
    await client.query(`CREATE DATABASE ${dbIdent} OWNER ${migrator}`);
    console.log(`database ${dbName}: created (owner app_migrator)`);
  } else {
    await client.query(`ALTER DATABASE ${dbIdent} OWNER TO ${migrator}`);
    console.log(`database ${dbName}: re-asserted (owner app_migrator)`);
  }
  for (const role of roles) {
    await client.query(`ALTER ROLE ${client.escapeIdentifier(role.role)} IN DATABASE ${dbIdent} RESET ALL`);
  }
  await client.query(`REVOKE ALL ON DATABASE ${dbIdent} FROM PUBLIC`);
  await client.query(`GRANT CONNECT ON DATABASE ${dbIdent} TO ${migrator}, ${runtime}, ${worker}`);
  // The application roles have no business in the system databases of this local cluster.
  for (const system of ['postgres', 'template1']) {
    await client.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${client.escapeIdentifier(system)} FROM PUBLIC`);
  }
} finally {
  await client.end();
}
console.log('db:bootstrap complete');
