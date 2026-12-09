#!/usr/bin/env node
// Two synthetic organizations for local development, created through the real core libraries
// (identity, tenancy) as app_runtime, so fixtures obey the same rules as the API.
// Run after `pnpm run build` (it imports the built packages): `pnpm run db:fixtures`.
//
// - Alpha Ltd and Beta Ltd, each with one member per workspace role:
//   <org>-owner, <org>-manager, <org>-shift-lead, <org>-operator, <org>-service-agent, <org>-customer
// - platform-admin: platform_admin binding (needs DATABASE_MIGRATION_URL; support access still
//   needs MFA, which the dev IdP never asserts, so it stays closed by design)
//
// Subjects equal the dev IdP account ids (apps/dev-idp/src/main.ts) under the issuer
// DEV_IDP_ISSUER (default http://127.0.0.1:4000), so signing in through the dev IdP lands in
// these accounts. Idempotent: existing users, organizations and memberships are kept.
// Safety: runs only with APP_ENV=local|test and loopback database URLs. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { isLoopbackHost, loadConfig } from '@saas/config';
import { createPool, withContext } from '@saas/db';
import { provisionUser } from '@saas/identity';
import { acceptInvitation, ConflictError, createInvitation, createOrganization, withWorkspace } from '@saas/tenancy';
import pg from 'pg';

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile('.env');
  } catch {
    // Variables may come from the shell instead.
  }
}

function fail(message) {
  console.error(`db:fixtures: ${message}`);
  process.exit(1);
}

const env = process.env;
if (!['local', 'test'].includes(env.APP_ENV ?? '')) fail('APP_ENV must be local or test.');
let config;
try {
  config = loadConfig(env);
} catch (error) {
  fail(error instanceof Error ? error.message : 'invalid configuration');
}
for (const name of ['DATABASE_URL', 'DATABASE_MIGRATION_URL']) {
  const value = config[name];
  if (value !== undefined && !isLoopbackHost(new URL(value).hostname)) fail(`${name} must point to a loopback host.`);
}

const issuer = env.DEV_IDP_ISSUER ?? 'http://127.0.0.1:4000';
const issuerUrl = new URL(issuer);
if (!isLoopbackHost(issuerUrl.hostname)) fail('DEV_IDP_ISSUER must be a loopback URL.');

const runtime = createPool(config.DATABASE_URL, { max: 2, applicationName: 'db-fixtures' });
const cid = () => `fixtures-${randomUUID()}`;

async function user(id, email, name) {
  const result = await provisionUser(
    runtime,
    { issuer, subject: id, email, emailVerified: true, name, authTime: new Date(), acr: null, amr: ['pwd'] },
    cid(),
  );
  if (!result.ok) fail(`user ${id} is deactivated`);
  return result.userId;
}

/** Find the user's workspace by slug through their own memberships, or create the organization. */
async function organization(ownerId, tenantName, slug) {
  try {
    return await createOrganization(
      runtime,
      ownerId,
      { tenantName, tenantSlug: slug, workspaceName: `${tenantName} HQ`, workspaceSlug: `${slug}-hq` },
      cid(),
    );
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    const rows = await withContext(runtime, { userId: ownerId }, (tx) =>
      tx.query(
        `SELECT w.tenant_id, w.id FROM app.memberships m JOIN app.workspaces w ON w.id = m.workspace_id
          WHERE m.user_id = $1 AND w.slug = $2`,
        [ownerId, `${slug}-hq`],
      ),
    );
    const row = rows.rows[0];
    if (!row) fail(`slug ${slug} is taken by another owner`);
    return { tenantId: row.tenant_id, workspaceId: row.id };
  }
}

async function member(org, ownerId, userId, email, role) {
  try {
    const { token } = await withWorkspace(
      runtime,
      { userId: ownerId, workspaceId: org.workspaceId, correlationId: cid() },
      (tx, actor) => createInvitation(tx, actor, { email, role }, cid()),
    );
    await acceptInvitation(runtime, userId, token, cid());
  } catch (error) {
    if (!(error instanceof ConflictError && ['already_member', 'invitation_open'].includes(error.code))) throw error;
  }
}

const ROLES = ['owner', 'manager', 'shift_lead', 'operator', 'service_agent', 'customer'];

try {
  const orgs = {};
  for (const [org, tenantName] of [
    ['alpha', 'Alpha Ltd'],
    ['beta', 'Beta Ltd'],
  ]) {
    const ids = {};
    for (const role of ROLES) {
      const id = `${org}-${role.replace('_', '-')}`;
      ids[role] = await user(id, `${role.replace('_', '-')}@${org}.example`, `${tenantName} ${role.replace('_', ' ')}`);
    }
    const ws = await organization(ids.owner, tenantName, org);
    for (const role of ROLES.slice(1)) {
      await member(ws, ids.owner, ids[role], `${role.replace('_', '-')}@${org}.example`, role);
    }
    orgs[org] = ws.workspaceId;
  }
  const admin = await user('platform-admin', 'admin@platform.example', 'Platform Admin');
  if (config.DATABASE_MIGRATION_URL !== undefined) {
    const migrator = new pg.Client({ connectionString: config.DATABASE_MIGRATION_URL });
    await migrator.connect();
    try {
      await migrator.query(
        `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason)
         SELECT $1, 'platform_admin', 'local development fixture'
          WHERE NOT EXISTS (SELECT 1 FROM app.platform_role_bindings
                             WHERE user_id = $1 AND role_key = 'platform_admin' AND revoked_at IS NULL)`,
        [admin],
      );
    } finally {
      await migrator.end();
    }
  }
  console.log(JSON.stringify({ issuer, workspaces: orgs, roles: ROLES, platformAdmin: admin }, null, 2));
} finally {
  await runtime.end();
}
