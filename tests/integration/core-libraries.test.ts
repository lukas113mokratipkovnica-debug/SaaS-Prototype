// The F1 core libraries (packages/db, core/*) against a real, migrated PostgreSQL, connecting as
// app_runtime and app_worker exactly as the API and worker will. Two organizations are created
// through the libraries themselves; every positive test has a cross-tenant or unauthorized twin.
// Requires a bootstrapped and migrated PostgreSQL (see docs/HANDOFF.md). Fails, never skips, without it.
import { randomUUID } from 'node:crypto';
import { listAudit, recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import { PERMISSIONS, ROLES } from '@saas/authorization';
import { createPool, withContext } from '@saas/db';
import { DEFAULT_RETRY, claimBatch, dispatchBatch, markPublished, processOnce } from '@saas/events';
import type { OutboxEvent } from '@saas/events';
import { IdempotencyConflictError, retryOnReceiptRace, runIdempotent } from '@saas/execution';
import type { VerifiedLogin } from '@saas/identity';
import {
  createSession,
  csrfTokenFor,
  hasRecentMfa,
  provisionUser,
  resolveSession,
  revokeAllSessions,
  revokeSession,
  verifyCsrfToken,
} from '@saas/identity';
import {
  ForbiddenError,
  MAX_OWNED_ORGANIZATIONS,
  NotFoundError,
  WorkspaceAccessDeniedError,
  acceptInvitation,
  changeMemberRole,
  closeSupportGrantsForSessions,
  createInvitation,
  createOrganization,
  deactivateMember,
  getWorkspace,
  listMembers,
  listMyWorkspaces,
  openSupportAccess,
  resolveActor,
  revokeSupportAccess,
  withWorkspace,
} from '@saas/tenancy';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

const runtime = createPool(requireEnv('DATABASE_URL'), { max: 6, applicationName: 'test-runtime' });
const worker = createPool(requireEnv('DATABASE_WORKER_URL'), { max: 2, applicationName: 'test-worker' });
const migrator = new pg.Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 1 });

const ISSUER = 'https://idp.test.invalid';
const cid = () => `test-${randomUUID()}`;
const suffix = () => randomUUID().slice(0, 8);

function login(subject: string, email: string | null, overrides: Partial<VerifiedLogin> = {}): VerifiedLogin {
  return {
    issuer: ISSUER,
    subject,
    email,
    emailVerified: email !== null,
    name: subject,
    authTime: new Date(),
    acr: null,
    amr: ['pwd'],
    ...overrides,
  };
}

async function newUser(label: string, email: string | null = `${label}-${suffix()}@example.test`) {
  const l = login(`${label}-${randomUUID()}`, email);
  const result = await provisionUser(runtime, l, cid());
  if (!result.ok) throw new Error('provisioning failed');
  return { userId: result.userId, login: l, email };
}

interface Org {
  tenantId: string;
  workspaceId: string;
  ownerId: string;
}

async function newOrg(label: string): Promise<Org> {
  const owner = await newUser(`${label}-owner`);
  const s = suffix();
  const created = await createOrganization(
    runtime,
    owner.userId,
    { tenantName: `${label} Ltd`, tenantSlug: `${label}-${s}`, workspaceName: `${label} HQ`, workspaceSlug: `hq-${s}` },
    cid(),
  );
  return { ...created, ownerId: owner.userId };
}

/** Invite `email` with `role` as `inviterId`, then accept as `userId`. */
async function addMember(org: Org, inviterId: string, user: { userId: string; email: string | null }, role: string) {
  const { token } = await withWorkspace(
    runtime,
    { userId: inviterId, workspaceId: org.workspaceId, correlationId: cid() },
    (tx, actor) => createInvitation(tx, actor, { email: user.email ?? '', role: role as 'operator' }, cid()),
  );
  await acceptInvitation(runtime, user.userId, token, cid());
}

const as = (org: Org, userId: string) => ({ userId, workspaceId: org.workspaceId, correlationId: cid() });

let a: Org;
let b: Org;

beforeAll(async () => {
  a = await newOrg('alpha');
  b = await newOrg('beta');
});

afterAll(async () => {
  await Promise.all([runtime.end(), worker.end(), migrator.end()]);
});

describe('authorization catalog', () => {
  it('equals the database catalog exactly (permissions, roles, grants)', async () => {
    const db = await withContext(
      runtime,
      {},
      async (tx) => ({
        permissions: (
          await tx.query<{ key: string; scope: string; description: string }>(
            'SELECT key, scope, description FROM app.permissions ORDER BY key',
          )
        ).rows,
        roles: (
          await tx.query<{ key: string; scope: string; assignable: boolean; description: string }>(
            'SELECT key, scope, assignable, description FROM app.roles ORDER BY key',
          )
        ).rows,
        grants: (
          await tx.query<{ role_key: string; permission_key: string }>(
            'SELECT role_key, permission_key FROM app.role_permissions ORDER BY role_key, permission_key',
          )
        ).rows.map((r) => `${r.role_key}:${r.permission_key}`),
      }),
      { readOnly: true },
    );
    const byKey = <T extends { key: string }>(rows: T[]) => [...rows].sort((x, y) => (x.key < y.key ? -1 : 1));
    expect(db.permissions).toEqual(
      byKey(Object.entries(PERMISSIONS).map(([key, p]) => ({ key, scope: p.scope, description: p.description }))),
    );
    expect(db.roles).toEqual(
      byKey(
        Object.entries(ROLES).map(([key, r]) => ({
          key,
          scope: r.scope,
          assignable: r.assignable,
          description: r.description,
        })),
      ),
    );
    expect(db.grants).toEqual(
      Object.entries(ROLES)
        .flatMap(([role, r]) => r.permissions.map((p) => `${role}:${p}`))
        .sort(),
    );
  });
});

describe('identity', () => {
  it('provisions a user once per (issuer, subject) and never links accounts by e-mail', async () => {
    const email = `shared-${suffix()}@example.test`;
    const first = login(`s-${randomUUID()}`, email);
    const r1 = await provisionUser(runtime, first, cid());
    const r2 = await provisionUser(runtime, first, cid());
    const other = await provisionUser(runtime, { ...first, issuer: 'https://other-idp.test.invalid' }, cid());
    expect(r1).toMatchObject({ ok: true, created: true });
    expect(r2).toMatchObject({ ok: true, created: false });
    if (!r1.ok || !r2.ok || !other.ok) throw new Error('unexpected');
    expect(r2.userId).toBe(r1.userId);
    expect(other.userId).not.toBe(r1.userId);
  });

  it('stops treating a stored e-mail as verified once the IdP no longer asserts one (review S1)', async () => {
    const subject = `s1-${randomUUID()}`;
    const first = await provisionUser(runtime, login(subject, `s1-${suffix()}@example.test`), cid());
    if (!first.ok) throw new Error('unexpected');
    const verified = async () =>
      (
        await withContext(runtime, { userId: first.userId }, (tx) =>
          tx.query<{ email_verified: boolean }>(`SELECT email_verified FROM app.users WHERE id = $1`, [first.userId]),
        )
      ).rows[0]?.email_verified;
    expect(await verified()).toBe(true);

    const again = await provisionUser(runtime, login(subject, null), cid());
    expect(again).toMatchObject({ ok: true, created: false });
    expect(await verified()).toBe(false);
  });

  it('resolves a session, binds CSRF to it, and stops resolving it after logout', async () => {
    const u = await newUser('sess');
    const s = await createSession(runtime, { userId: u.userId, login: u.login });
    const resolved = await resolveSession(runtime, s.token);
    expect(resolved?.userId).toBe(u.userId);
    expect(resolved?.isPlatformAdmin).toBe(false);
    expect(verifyCsrfToken(s.token, s.csrfToken)).toBe(true);
    expect(verifyCsrfToken(s.token, csrfTokenFor(`${s.token.slice(0, -1)}x`))).toBe(false);
    await revokeSession(runtime, s.token, cid());
    expect(await resolveSession(runtime, s.token)).toBeNull();
  });

  it('rejects malformed and unknown tokens, and revoke-all ends every session of the user only', async () => {
    expect(await resolveSession(runtime, 'not-a-token')).toBeNull();
    expect(await resolveSession(runtime, 'A'.repeat(43))).toBeNull();
    const u = await newUser('ra');
    const other = await newUser('rb');
    const s1 = await createSession(runtime, { userId: u.userId, login: u.login });
    const s2 = await createSession(runtime, { userId: u.userId, login: u.login });
    const s3 = await createSession(runtime, { userId: other.userId, login: other.login });
    expect(await revokeAllSessions(runtime, u.userId, 'revoke_all', cid())).toBe(2);
    expect(await resolveSession(runtime, s1.token)).toBeNull();
    expect(await resolveSession(runtime, s2.token)).toBeNull();
    expect((await resolveSession(runtime, s3.token))?.userId).toBe(other.userId);
  });

  it('treats MFA as present only with an MFA amr value and a recent auth_time', () => {
    const now = new Date();
    expect(hasRecentMfa({ amr: ['pwd'], authTime: now }, 15, now)).toBe(false);
    expect(hasRecentMfa({ amr: ['pwd', 'mfa'], authTime: now }, 15, now)).toBe(true);
    expect(hasRecentMfa({ amr: ['mfa'], authTime: new Date(now.getTime() - 16 * 60_000) }, 15, now)).toBe(false);
    // A single method is not a second factor by itself (review finding L2).
    for (const single of ['otp', 'pin', 'sms', 'fpt', 'hwk', 'swk', 'sc']) {
      expect(hasRecentMfa({ amr: ['pwd', single], authTime: now }, 15, now)).toBe(false);
    }
    // An auth_time in the future is not "recent" (review S4); a small clock skew is tolerated.
    expect(hasRecentMfa({ amr: ['mfa'], authTime: new Date(now.getTime() + 60 * 60_000) }, 15, now)).toBe(false);
    expect(hasRecentMfa({ amr: ['mfa'], authTime: new Date(now.getTime() + 30_000) }, 15, now)).toBe(true);
  });
});

describe('tenancy: workspace access is derived from membership', () => {
  it('lists only the caller’s own workspaces', async () => {
    const mine = await listMyWorkspaces(runtime, a.ownerId);
    expect(mine.map((w) => w.workspaceId)).toEqual([a.workspaceId]);
    expect(mine[0]?.role).toBe('owner');
  });

  it('resolves the owner in their workspace and sets the server-derived context', async () => {
    const seen = await withWorkspace(runtime, as(a, a.ownerId), async (tx, actor) => {
      expect(tx.context).toMatchObject({ tenantId: a.tenantId, workspaceId: a.workspaceId, userId: a.ownerId });
      return getWorkspace(tx, actor);
    });
    expect(seen.workspaceId).toBe(a.workspaceId);
  });

  it('denies another organization’s workspace and an unknown workspace identically', async () => {
    const run = (workspaceId: string) =>
      withWorkspace(runtime, { userId: a.ownerId, workspaceId, correlationId: cid() }, () =>
        Promise.resolve('reached'),
      );
    await expect(run(b.workspaceId)).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
    await expect(run(randomUUID())).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
    await expect(run('not-a-uuid')).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
  });

  it('IDOR: a forged actor for another workspace reads nothing through RLS', async () => {
    // Even if application code were tricked into using B's ids, the transaction context is A's.
    const forged: WorkspaceActor = {
      kind: 'member',
      userId: a.ownerId,
      tenantId: b.tenantId,
      workspaceId: b.workspaceId,
      role: 'owner',
    };
    await withWorkspace(runtime, as(a, a.ownerId), async (tx) => {
      await expect(getWorkspace(tx, forged)).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
      const members = await listMembers(tx, forged, { limit: 10 });
      expect(members.items).toEqual([]);
    });
  });

  it('rejects a duplicate tenant slug, but returns the caller its own organization on a repeat (review S3)', async () => {
    const u = await newUser('dup');
    const other = await newUser('dup-other');
    const slug = `dup-${suffix()}`;
    const input = { tenantName: 'Dup', tenantSlug: slug, workspaceName: 'Main', workspaceSlug: 'main' };
    const created = await createOrganization(runtime, u.userId, input, cid());
    // The same caller repeating the same request gets the same organization, not a second one.
    expect(await createOrganization(runtime, u.userId, input, cid())).toEqual(created);
    // Another user, or the same user with different details, still gets slug_taken.
    await expect(createOrganization(runtime, other.userId, input, cid())).rejects.toMatchObject({
      code: 'slug_taken',
    });
    await expect(
      createOrganization(runtime, u.userId, { ...input, tenantName: 'Changed' }, cid()),
    ).rejects.toMatchObject({ code: 'slug_taken' });
  });

  it('limits how many organizations one user owns, also under concurrent creates (review S3)', async () => {
    const u = await newUser('quota');
    const s = suffix();
    const make = (i: number) =>
      createOrganization(
        runtime,
        u.userId,
        {
          tenantName: `Q${String(i)}`,
          tenantSlug: `q-${s}-${String(i)}`,
          workspaceName: 'Main',
          workspaceSlug: 'main',
        },
        cid(),
      );
    const outcomes = await Promise.allSettled(Array.from({ length: MAX_OWNED_ORGANIZATIONS + 3 }, (_, i) => make(i)));
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(MAX_OWNED_ORGANIZATIONS);
    const refused = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(r.reason).toMatchObject({ code: 'organization_limit' });
  });
});

describe('tenancy: invitations and roles', () => {
  it('lets an owner invite; the invitee joins with the invited role and appears in the member list', async () => {
    const op = await newUser('op');
    await addMember(a, a.ownerId, op, 'operator');
    const page = await withWorkspace(runtime, as(a, a.ownerId), (tx, actor) => listMembers(tx, actor, { limit: 50 }));
    expect(page.items.find((m) => m.userId === op.userId)?.role).toBe('operator');
    expect(await listMyWorkspaces(runtime, op.userId)).toHaveLength(1);
  });

  it('refuses an invitation accepted by a user whose verified e-mail differs, and closed invitations', async () => {
    const intended = `intended-${suffix()}@example.test`;
    const { token } = await withWorkspace(runtime, as(a, a.ownerId), (tx, actor) =>
      createInvitation(tx, actor, { email: intended, role: 'operator' }, cid()),
    );
    const stranger = await newUser('stranger');
    await expect(acceptInvitation(runtime, stranger.userId, token, cid())).rejects.toMatchObject({
      code: 'email_mismatch',
    });
    const unverified = await provisionUser(
      runtime,
      login(`unv-${randomUUID()}`, intended, { emailVerified: false }),
      cid(),
    );
    if (!unverified.ok) throw new Error('unexpected');
    await expect(acceptInvitation(runtime, unverified.userId, token, cid())).rejects.toMatchObject({
      code: 'email_mismatch',
    });
    const right = await provisionUser(runtime, login(`ok-${randomUUID()}`, intended), cid());
    if (!right.ok) throw new Error('unexpected');
    await acceptInvitation(runtime, right.userId, token, cid());
    await expect(acceptInvitation(runtime, right.userId, token, cid())).rejects.toMatchObject({
      code: 'invitation_closed',
    });
    await expect(acceptInvitation(runtime, right.userId, 'x'.repeat(43), cid())).rejects.toBeInstanceOf(NotFoundError);
  });

  it('denies inviting to operators and escalation above one’s own rank', async () => {
    const op = await newUser('op2');
    await addMember(a, a.ownerId, op, 'operator');
    const mgr = await newUser('mgr');
    await addMember(a, a.ownerId, mgr, 'manager');
    await expect(
      withWorkspace(runtime, as(a, op.userId), (tx, actor) =>
        createInvitation(tx, actor, { email: `x-${suffix()}@example.test`, role: 'customer' }, cid()),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      withWorkspace(runtime, as(a, mgr.userId), (tx, actor) =>
        createInvitation(tx, actor, { email: `y-${suffix()}@example.test`, role: 'owner' }, cid()),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      withWorkspace(runtime, as(a, mgr.userId), (tx, actor) =>
        changeMemberRole(tx, actor, op.userId, 'manager', cid()),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      withWorkspace(runtime, as(a, mgr.userId), (tx, actor) => changeMemberRole(tx, actor, mgr.userId, 'owner', cid())),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Allowed: manager promotes operator to shift lead.
    await withWorkspace(runtime, as(a, mgr.userId), (tx, actor) =>
      changeMemberRole(tx, actor, op.userId, 'shift_lead', cid()),
    );
  });

  it('cannot target a member of another organization', async () => {
    const bOp = await newUser('bop');
    await addMember(b, b.ownerId, bOp, 'operator');
    await expect(
      withWorkspace(runtime, as(a, a.ownerId), (tx, actor) => deactivateMember(tx, actor, bOp.userId, cid())),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('keeps at least one owner when two owners demote each other concurrently', async () => {
    const org = await newOrg('owners');
    const second = await newUser('owner2');
    await addMember(org, org.ownerId, second, 'owner');
    const results = await Promise.allSettled([
      withWorkspace(runtime, as(org, org.ownerId), (tx, actor) =>
        changeMemberRole(tx, actor, second.userId, 'manager', cid()),
      ),
      withWorkspace(runtime, as(org, second.userId), (tx, actor) =>
        changeMemberRole(tx, actor, org.ownerId, 'manager', cid()),
      ),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    // The loser either sees its own role revoked (no longer a member with a role) or a stale role.
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(Error);
    const page = await withWorkspace(runtime, as(org, org.ownerId), (tx, actor) =>
      listMembers(tx, actor, { limit: 10 }),
    ).catch(() => withWorkspace(runtime, as(org, second.userId), (tx, actor) => listMembers(tx, actor, { limit: 10 })));
    expect(page.items.filter((m) => m.role === 'owner')).toHaveLength(1);
  });

  it('deactivation removes access immediately', async () => {
    const op = await newUser('gone');
    await addMember(a, a.ownerId, op, 'operator');
    await withWorkspace(runtime, as(a, a.ownerId), (tx, actor) => deactivateMember(tx, actor, op.userId, cid()));
    await expect(withWorkspace(runtime, as(a, op.userId), () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );
    expect(await listMyWorkspaces(runtime, op.userId)).toEqual([]);
  });
});

describe('support access (founder/platform)', () => {
  it('needs platform_admin and MFA, is read-only, time-boxed, and audited on every use', async () => {
    const admin = await newUser('admin');
    const session = await createSession(runtime, { userId: admin.userId, login: admin.login });
    const viaSession = (org: Org, correlationId = cid()) => ({
      ...as(org, admin.userId),
      sessionId: session.sessionId,
      correlationId,
    });
    const request = {
      userId: admin.userId,
      sessionId: session.sessionId,
      hasRecentMfa: true,
      workspaceId: a.workspaceId,
      reason: 'Customer ticket 1234: cannot see members',
      minutes: 30,
    };
    await expect(openSupportAccess(runtime, request, cid())).rejects.toBeInstanceOf(ForbiddenError);
    await migrator.query(
      `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason) VALUES ($1, 'platform_admin', $2)`,
      [admin.userId, 'integration test fixture'],
    );
    await expect(openSupportAccess(runtime, { ...request, hasRecentMfa: false }, cid())).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(openSupportAccess(runtime, { ...request, minutes: 241 }, cid())).rejects.toThrow('invalid minutes');
    // No access before a grant.
    await expect(withWorkspace(runtime, as(a, admin.userId), () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );
    const grant = await openSupportAccess(runtime, request, cid());
    const used = cid();
    const members = await withWorkspace(runtime, viaSession(a, used), (tx, actor) => {
      expect(actor.kind).toBe('support');
      return listMembers(tx, actor, { limit: 5 });
    });
    expect(members.items.length).toBeGreaterThan(0);
    await expect(
      withWorkspace(runtime, viaSession(a), (tx, actor) =>
        createInvitation(tx, actor, { email: `s-${suffix()}@example.test`, role: 'customer' }, cid()),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Read-only is enforced by the database, not only by permissions (N1, I-7): even a granted insert
    // fails with SQLSTATE 25006 (read_only_sql_transaction).
    await expect(
      withWorkspace(runtime, viaSession(a), (tx, actor) =>
        recordAudit(tx, {
          tenantId: a.tenantId,
          workspaceId: a.workspaceId,
          actorType: 'support',
          actorId: actor.userId,
          action: 'support.probe_write',
          outcome: 'success',
          correlationId: cid(),
        }),
      ),
    ).rejects.toMatchObject({ code: '25006' });
    // The grant is for A only.
    await expect(withWorkspace(runtime, viaSession(b), () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );
    // Bound to the session that opened it (review finding L3): no session or another session is refused.
    await expect(withWorkspace(runtime, as(a, admin.userId), () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );
    const other = await createSession(runtime, { userId: admin.userId, login: admin.login });
    await expect(
      withWorkspace(runtime, { ...as(a, admin.userId), sessionId: other.sessionId }, () => Promise.resolve('reached')),
    ).rejects.toBeInstanceOf(WorkspaceAccessDeniedError);
    const audit = await withWorkspace(runtime, as(a, a.ownerId), (tx) => listAudit(tx, { limit: 100 }));
    expect(audit.items.some((e) => e.action === 'support.access_opened' && e.targetId === grant.grantId)).toBe(true);
    expect(audit.items.some((e) => e.action === 'support.access_used' && e.correlationId === used)).toBe(true);
  });

  async function adminWithGrant(org: Org) {
    const admin = await newUser('admin');
    await migrator.query(
      `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason) VALUES ($1, 'platform_admin', $2)`,
      [admin.userId, 'integration test fixture'],
    );
    const session = await createSession(runtime, { userId: admin.userId, login: admin.login });
    const grant = await openSupportAccess(
      runtime,
      {
        userId: admin.userId,
        sessionId: session.sessionId,
        hasRecentMfa: true,
        workspaceId: org.workspaceId,
        reason: 'Customer ticket 5678: investigate a billing question',
        minutes: 60,
      },
      cid(),
    );
    const access = { ...as(org, admin.userId), sessionId: session.sessionId };
    await expect(withWorkspace(runtime, access, () => Promise.resolve('reached'))).resolves.toBe('reached');
    return { admin, session, grant, access };
  }

  it('ends a grant with its session and on explicit revocation', async () => {
    const one = await adminWithGrant(a);
    await revokeAllSessions(runtime, one.admin.userId, 'revoke_all', cid());
    await expect(withWorkspace(runtime, one.access, () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );

    const two = await adminWithGrant(a);
    // Another admin cannot revoke it (not found), the holder can, and revoking twice is a no-op.
    const stranger = await adminWithGrant(b);
    await expect(
      revokeSupportAccess(runtime, { userId: stranger.admin.userId, grantId: two.grant.grantId }, cid()),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(withWorkspace(runtime, two.access, () => Promise.resolve('reached'))).resolves.toBe('reached');
    await revokeSupportAccess(runtime, { userId: two.admin.userId, grantId: two.grant.grantId }, cid());
    await revokeSupportAccess(runtime, { userId: two.admin.userId, grantId: two.grant.grantId }, cid());
    await expect(withWorkspace(runtime, two.access, () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );
    const audit = await withWorkspace(runtime, as(a, a.ownerId), (tx) => listAudit(tx, { limit: 100 }));
    expect(audit.items.some((e) => e.action === 'support.access_revoked' && e.targetId === two.grant.grantId)).toBe(
      true,
    );
  });

  it('closes the grants of sessions that ended in any way, and only those, once', async () => {
    const one = await adminWithGrant(a);
    // The same admin, a second live session with a grant for B.
    const live = await createSession(runtime, { userId: one.admin.userId, login: one.admin.login });
    const liveGrant = await openSupportAccess(
      runtime,
      {
        userId: one.admin.userId,
        sessionId: live.sessionId,
        hasRecentMfa: true,
        workspaceId: b.workspaceId,
        reason: 'Customer ticket 9012: second session stays open',
        minutes: 60,
      },
      cid(),
    );
    // The first session went idle: not revoked, just expired.
    await withContext(runtime, { userId: one.admin.userId }, (tx) =>
      tx.query(`UPDATE app.sessions SET idle_expires_at = now() - interval '1 second' WHERE id = $1`, [
        one.session.sessionId,
      ]),
    );
    // Another admin's grant of an ended session is not touched by this user's sweep (review I-G).
    const stranger = await adminWithGrant(b);
    await withContext(runtime, { userId: stranger.admin.userId }, (tx) =>
      tx.query(`UPDATE app.sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE id = $1`, [
        stranger.session.sessionId,
      ]),
    );
    await expect(closeSupportGrantsForSessions(runtime, { userId: one.admin.userId }, cid())).resolves.toBe(1);
    const strangerOpen = await withContext(runtime, { userId: stranger.admin.userId }, (tx) =>
      tx.query(`SELECT 1 FROM app.support_access_grants WHERE id = $1 AND revoked_at IS NULL`, [
        stranger.grant.grantId,
      ]),
    );
    expect(strangerOpen.rowCount).toBe(1);
    await expect(closeSupportGrantsForSessions(runtime, { userId: one.admin.userId }, cid())).resolves.toBe(0);
    const liveAccess = { ...as(b, one.admin.userId), sessionId: live.sessionId };
    await expect(withWorkspace(runtime, liveAccess, () => Promise.resolve('reached'))).resolves.toBe('reached');
    const audit = await withWorkspace(runtime, as(a, a.ownerId), (tx) => listAudit(tx, { limit: 100 }));
    expect(
      audit.items.filter((e) => e.action === 'support.access_revoked' && e.targetId === one.grant.grantId),
    ).toHaveLength(1);
    const open = await withContext(runtime, { userId: one.admin.userId }, (tx) =>
      tx.query<{ id: string }>(`SELECT id FROM app.support_access_grants WHERE user_id = $1 AND revoked_at IS NULL`, [
        one.admin.userId,
      ]),
    );
    expect(open.rows.map((r) => r.id)).toEqual([liveGrant.grantId]);
  });

  it('refuses support access to a suspended workspace', async () => {
    const org = await newOrg('susp');
    const three = await adminWithGrant(org);
    // As a platform operation would: runtime role under the workspace's own context (RLS forced).
    const suspended = await withContext(runtime, { tenantId: org.tenantId, workspaceId: org.workspaceId }, (tx) =>
      tx.query(`UPDATE app.workspaces SET status = 'suspended' WHERE id = $1`, [org.workspaceId]),
    );
    expect(suspended.rowCount).toBe(1);
    await expect(withWorkspace(runtime, three.access, () => Promise.resolve('reached'))).rejects.toBeInstanceOf(
      WorkspaceAccessDeniedError,
    );
    // A refused support lookup leaves the transaction context as it found it (finding N4).
    const after = await withContext(runtime, { userId: three.admin.userId }, async (tx) => {
      const actor = await resolveActor(tx, three.admin.userId, org.workspaceId, three.session.sessionId);
      return { actor, context: { ...tx.context } };
    });
    expect(after.actor).toBeNull();
    expect(after.context).toEqual({ userId: three.admin.userId });
  });
});

describe('audit isolation', () => {
  it('shows each workspace only its own audit events', async () => {
    const aAudit = await withWorkspace(runtime, as(a, a.ownerId), (tx) => listAudit(tx, { limit: 100 }));
    const bAudit = await withWorkspace(runtime, as(b, b.ownerId), (tx) => listAudit(tx, { limit: 100 }));
    expect(aAudit.items.length).toBeGreaterThan(0);
    const aIds = new Set(aAudit.items.map((e) => e.id));
    expect(bAudit.items.some((e) => aIds.has(e.id))).toBe(false);
    expect(aAudit.items.every((e) => e.targetId !== b.workspaceId)).toBe(true);
  });
});

describe('idempotent commands inside the workspace transaction', () => {
  const invite = (key: string, email: string) =>
    retryOnReceiptRace(() =>
      withWorkspace(runtime, as(a, a.ownerId), (tx, actor) =>
        runIdempotent(tx, { idempotencyKey: key, operation: 'members.invite', request: { email } }, async () => {
          const inv = await createInvitation(tx, actor, { email, role: 'customer' }, cid());
          return { status: 201, body: { invitationId: inv.invitationId } };
        }),
      ),
    );

  it('replays the stored response and refuses the same key for a different request', async () => {
    const key = `key-${randomUUID()}`;
    const email = `idem-${suffix()}@example.test`;
    const first = await invite(key, email);
    const again = await invite(key, email);
    expect(first.replayed).toBe(false);
    expect(again).toMatchObject({ replayed: true, status: 201, body: first.body });
    await expect(invite(key, `other-${suffix()}@example.test`)).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it('runs a concurrent duplicate once', async () => {
    const key = `key-${randomUUID()}`;
    const email = `race-${suffix()}@example.test`;
    const results = await Promise.all([invite(key, email), invite(key, email), invite(key, email)]);
    const ids = new Set(results.map((r) => JSON.stringify(r.body)));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
  });

  it('scopes receipts per workspace and actor', async () => {
    const key = `key-${randomUUID()}`;
    const run = (org: Org) =>
      withWorkspace(runtime, as(org, org.ownerId), (tx) =>
        runIdempotent(tx, { idempotencyKey: key, operation: 'members.invite', request: { n: 1 } }, () =>
          Promise.resolve({ status: 200, body: { org: org.workspaceId } }),
        ),
      );
    const ra = await run(a);
    const rb = await run(b);
    expect(rb.replayed).toBe(false);
    expect(rb.body).not.toEqual(ra.body);
  });
});

describe('outbox delivery as app_worker', () => {
  it('delivers events written in business transactions at least once and dedups consumers', async () => {
    const org = await newOrg('outbox');
    const delivered: OutboxEvent[] = [];
    for (let i = 0; i < 20 && !delivered.some((e) => e.workspaceId === org.workspaceId); i++) {
      const result = await dispatchBatch(
        worker,
        new Map([
          [
            'workspace.created.v1',
            [
              (e: OutboxEvent) => {
                delivered.push(e);
                return Promise.resolve();
              },
            ],
          ],
        ]),
        { limit: 50 },
      );
      if (result.claimed === 0) break;
    }
    const mine = delivered.find((e) => e.workspaceId === org.workspaceId);
    expect(mine).toMatchObject({ type: 'workspace.created.v1', tenantId: org.tenantId, actorId: org.ownerId });
    if (!mine) throw new Error('unreachable');
    let effects = 0;
    const effect = () => {
      effects++;
      return Promise.resolve();
    };
    expect(await processOnce(worker, 'test.consumer', mine, effect)).toBe(true);
    expect(await processOnce(worker, 'test.consumer', mine, effect)).toBe(false);
    expect(effects).toBe(1);
    // A published event is never claimed again.
    const again = await claimBatch(worker, { limit: 100, leaseMs: 1_000 });
    expect(again.some((e) => e.id === mine.id)).toBe(false);
    for (const e of again) await markPublished(worker, e);
  });

  it('dead-letters an event whose worker kept dying instead of reclaiming it forever', async () => {
    const org = await newOrg('poison');
    // As if a handler crashed the worker on every attempt: the limit is used up and only the lease
    // expired, so markFailed never ran.
    const poisoned = await withContext(worker, {}, (tx) =>
      tx.query<{ id: string }>(
        `UPDATE app.outbox_events SET attempts = $2, claim_token = gen_random_uuid(),
                claimed_until = now() - interval '1 second'
          WHERE workspace_id = $1 AND status = 'pending' RETURNING id`,
        [org.workspaceId, DEFAULT_RETRY.maxAttempts],
      ),
    );
    expect(poisoned.rowCount).toBeGreaterThan(0);
    const claimed = await claimBatch(worker, { limit: 100, leaseMs: 1_000 });
    for (const e of claimed) await markPublished(worker, e);
    expect(claimed.some((e) => e.workspaceId === org.workspaceId)).toBe(false);
    const state = await withContext(worker, {}, (tx) =>
      tx.query<{ status: string; last_error: string | null }>(
        `SELECT status, last_error FROM app.outbox_events WHERE workspace_id = $1`,
        [org.workspaceId],
      ),
    );
    expect(state.rows.every((r) => r.status === 'dead' && r.last_error?.startsWith('attempt limit'))).toBe(true);
  });

  it('dead-letters at most `limit` exhausted events per claim (finding I-7)', async () => {
    const org = await newOrg('poison-limit');
    await withWorkspace(runtime, as(org, org.ownerId), (tx, actor) =>
      createInvitation(tx, actor, { email: `p-${suffix()}@example.test`, role: 'customer' }, cid()),
    );
    const poisoned = await withContext(worker, {}, (tx) =>
      tx.query<{ id: string }>(
        `UPDATE app.outbox_events SET attempts = $2, claim_token = gen_random_uuid(),
                claimed_until = now() - interval '1 second'
          WHERE workspace_id = $1 AND status = 'pending' RETURNING id`,
        [org.workspaceId, DEFAULT_RETRY.maxAttempts],
      ),
    );
    expect(poisoned.rowCount).toBeGreaterThanOrEqual(2);
    const deadCount = async () =>
      (
        await withContext(worker, {}, (tx) =>
          tx.query(`SELECT 1 FROM app.outbox_events WHERE workspace_id = $1 AND status = 'dead'`, [org.workspaceId]),
        )
      ).rowCount;
    for (const e of await claimBatch(worker, { limit: 1, leaseMs: 1_000 })) await markPublished(worker, e);
    expect(await deadCount()).toBe(1);
    for (const e of await claimBatch(worker, { limit: 100, leaseMs: 1_000 })) await markPublished(worker, e);
    expect(await deadCount()).toBe(poisoned.rowCount);
  });

  it('a runtime transaction without workspace context cannot write outbox events', async () => {
    await expect(
      withContext(runtime, { userId: a.ownerId }, (tx) =>
        tx.query(
          `INSERT INTO app.outbox_events (tenant_id, workspace_id, id, type, schema_version, actor_type, actor_id,
             correlation_id, aggregate_type, aggregate_id, payload)
           VALUES ($1, $2, $3, 'x.y.v1', 1, 'system', NULL, 'c', 'x', 'x', '{}')`,
          [b.tenantId, b.workspaceId, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('pooled connections do not leak context', () => {
  it('a later transaction on the same pooled connection sees no earlier context', async () => {
    const single = createPool(requireEnv('DATABASE_URL'), { max: 1 });
    try {
      await withContext(single, { tenantId: a.tenantId, workspaceId: a.workspaceId, userId: a.ownerId }, (tx) =>
        tx.query('SELECT 1'),
      );
      // A session-level SET that someone might add by mistake must not survive either.
      const client = await single.connect();
      await client.query(`SELECT set_config('app.workspace_id', $1, false)`, [a.workspaceId]);
      client.release();
      const seen = await withContext(single, {}, async (tx) => {
        const ctx = await tx.query<{ ws: string; tenant: string; user: string }>(
          `SELECT current_setting('app.workspace_id', true) AS ws, current_setting('app.tenant_id', true) AS tenant,
                  current_setting('app.user_id', true) AS user`,
        );
        const rows = await tx.query('SELECT 1 FROM app.workspaces');
        return { ctx: ctx.rows[0], visible: rows.rowCount };
      });
      expect(seen.ctx).toEqual({ ws: '', tenant: '', user: '' });
      expect(seen.visible).toBe(0);
    } finally {
      await single.end();
    }
  });
});
