// Shared fixtures for the F3 (Phase 03) integration tests.
// SYNTHETIC TEST DATA ONLY: invented organizations, people and products ("TEST FIXTURE").
// Requires a bootstrapped and migrated PostgreSQL (docs/HANDOFF.md). Fails, never skips, without it.
import { randomUUID } from 'node:crypto';
import type { WorkspaceActor, WorkspaceRole } from '@saas/authorization';
import { isWorkspaceRole } from '@saas/authorization';
import type { Pool } from '@saas/db';
import { createPool, withContext } from '@saas/db';
import type { ModuleDeps } from '@saas/module-kernel';
import { fixtureEntitlements } from '@saas/module-kernel';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).`);
  return value;
}

export const runtimePool: Pool = createPool(requireEnv('DATABASE_URL'), { max: 12, applicationName: 'f3-tests' });
export const workerPool: Pool = createPool(requireEnv('DATABASE_WORKER_URL'), {
  max: 4,
  applicationName: 'f3-tests-worker',
});

export const ALL_MODULES = [
  'mod.customer-profiles',
  'mod.digital-catalogue',
  'mod.stock-management',
  'mod.orders',
  'mod.reservations',
];

const ISSUER = 'https://idp.test.invalid';

export interface Org {
  label: string;
  tenantId: string;
  workspaceId: string;
  users: Record<string, { userId: string; role: WorkspaceRole }>;
}

/** Insert a user the way F1 login does (issuer/subject context), then a membership and role. */
async function seedUser(org: Org, key: string, role: WorkspaceRole): Promise<void> {
  const userId = randomUUID();
  const subject = `${org.label}-${key}-${userId}`;
  await withContext(runtimePool, { authIssuer: ISSUER, authSubject: subject }, async (tx) => {
    await tx.query(`INSERT INTO app.users (id, kind, display_name, email) VALUES ($1, 'human', $2, $3)`, [
      userId,
      `Test ${key} (${org.label})`,
      `${key}.${userId.slice(0, 8)}@example.test`,
    ]);
    await tx.query(`INSERT INTO app.user_identities (issuer, subject, user_id) VALUES ($1, $2, $3)`, [
      ISSUER,
      subject,
      userId,
    ]);
  });
  await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO app.memberships (tenant_id, workspace_id, user_id, status) VALUES ($1, $2, $3, 'active')`,
      [org.tenantId, org.workspaceId, userId],
    );
    await tx.query(
      `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by) VALUES ($1, $2, $3, $4, $5, $4)`,
      [org.tenantId, org.workspaceId, randomUUID(), userId, role],
    );
  });
  org.users[key] = { userId, role };
}

/** A synthetic organization with one workspace and the given members. */
export async function seedOrg(label: string, members: Record<string, WorkspaceRole>): Promise<Org> {
  const org: Org = { label, tenantId: randomUUID(), workspaceId: randomUUID(), users: {} };
  await withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, async (tx) => {
    await tx.query(`INSERT INTO app.tenants (id, slug, name, status) VALUES ($1, $2, $3, 'active')`, [
      org.tenantId,
      `${label}-${org.tenantId.slice(0, 8)}`,
      `TEST FIXTURE ${label}`,
    ]);
    await tx.query(
      `INSERT INTO app.workspaces (tenant_id, id, slug, name, status) VALUES ($1, $2, 'main', 'Main', 'active')`,
      [org.tenantId, org.workspaceId],
    );
  });
  for (const [key, role] of Object.entries(members)) await seedUser(org, key, role);
  return org;
}

/**
 * Resolve the acting principal the way the server must: from the user id (verified session) plus
 * a server-side membership and role lookup under RLS. Never from request data.
 * (Stand-in for F1 core/tenancy, which is not implemented yet.)
 */
export async function resolveActor(org: Org, key: string): Promise<WorkspaceActor> {
  const user = org.users[key];
  if (!user) throw new Error(`no fixture user ${key}`);
  const role = await withContext(runtimePool, { userId: user.userId }, async (tx) => {
    const { rows } = await tx.query<{ role_key: string }>(
      `SELECT rb.role_key FROM app.role_bindings rb
         JOIN app.memberships m ON m.workspace_id = rb.workspace_id AND m.user_id = rb.user_id
        WHERE rb.workspace_id = $1 AND rb.user_id = $2 AND rb.revoked_at IS NULL AND m.status = 'active'`,
      [org.workspaceId, user.userId],
    );
    return rows[0]?.role_key;
  });
  if (!isWorkspaceRole(role)) throw new Error('no active membership');
  return { kind: 'member', userId: user.userId, tenantId: org.tenantId, workspaceId: org.workspaceId, role };
}

export function depsFor(enabled: Record<string, readonly string[]>, now?: () => Date): ModuleDeps {
  return { pool: runtimePool, entitlements: fixtureEntitlements(enabled), ...(now ? { now } : {}) };
}

let counter = 0;
/** Fresh idempotency key and correlation id per command. */
export function meta(label = 'cmd') {
  counter++;
  return {
    idempotencyKey: `${label}-${Date.now()}-${counter}-${randomUUID().slice(0, 8)}`,
    correlationId: `corr-${label}-${counter}`,
  };
}

/** Raw read in a workspace context as the runtime role (for evidence and invariants). */
export function readAs<T extends Record<string, unknown>>(org: Org, sql: string, values: unknown[] = []): Promise<T[]> {
  return withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId }, async (tx) => {
    const { rows } = await tx.query<T>(sql, values);
    return rows;
  });
}

/** Every day 00:00-24:00 (orders) and 08:00-20:00 (bookings): used where hours are not under test. */
export const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ isoWeekday: d, opensMinute: 0, closesMinute: 1440 }));
export const BUSINESS_HOURS = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
  isoWeekday: d,
  opensMinute: 480,
  closesMinute: 1200,
}));

export const DEFAULT_SETTINGS = {
  timeZone: 'Europe/Zagreb',
  currency: 'EUR',
  ordersAutoAccept: false,
  maxOrderLines: 20,
  bookingSlotMinutes: 15,
  bookingMinNoticeMinutes: 60,
  bookingHorizonDays: 365,
  customerCancelCutoffMinutes: 120,
  reminderLeadMinutes: 1440,
};

/** Local calendar date (YYYY-MM-DD) in a zone, `days` from `from`. */
export function localDate(timeZone: string, days: number, from = new Date()): string {
  const d = new Date(from.getTime() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
