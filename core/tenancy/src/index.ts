import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { recordAudit, recordSecurityEvent } from '@saas/audit';
import type { Decision, WorkspaceActor, WorkspaceRole } from '@saas/authorization';
import { authorize, canAssignRole, canManageMember, isWorkspaceRole } from '@saas/authorization';
import type { Pool, TransactionOptions, Tx } from '@saas/db';
import { PG_UNIQUE_VIOLATION, pgConstraint, pgErrorCode, withContext } from '@saas/db';
import { enqueue } from '@saas/events';

/**
 * Tenancy (ADR-0013, ADR-0015): organizations (tenants), workspaces, memberships, role bindings,
 * invitations and time-boxed support access.
 *
 * The workspace context of every transaction is derived here, on the server, from the verified
 * user id (a resolved session) and a membership or support-grant row read in the same
 * transaction. Ids in a request only say which workspace the caller asks for; they never grant
 * access. Each state change writes its audit event and outbox event in the same transaction.
 */

// Errors ------------------------------------------------------------------------------------------

/** The caller has no access to the workspace, or it does not exist. Deliberately indistinguishable. */
export class WorkspaceAccessDeniedError extends Error {
  constructor() {
    super('workspace not found');
    this.name = 'WorkspaceAccessDeniedError';
  }
}

export class ForbiddenError extends Error {
  /** `recorded`: the service already stored this denial as a security event; the API need not. */
  constructor(
    readonly reason: string,
    readonly recorded = false,
  ) {
    super('forbidden');
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends Error {
  constructor(readonly resource: string) {
    super(`${resource} not found`);
    this.name = 'NotFoundError';
  }
}

export type ConflictCode =
  | 'slug_taken'
  | 'already_member'
  | 'invitation_open'
  | 'invitation_closed'
  | 'last_owner'
  | 'stale_role'
  | 'email_mismatch'
  | 'organization_limit';

export class ConflictError extends Error {
  constructor(readonly code: ConflictCode) {
    super(code);
    this.name = 'ConflictError';
  }
}

/**
 * Input that passed the API schema but not the service's own rule (for example an e-mail local part
 * over 64 characters). A client error, answered 400, never a server error (review S7).
 */
export class InvalidInputError extends Error {
  constructor(readonly field: string) {
    super(`invalid ${field}`);
    this.name = 'InvalidInputError';
  }
}

function ensure(decision: Decision): void {
  if (!decision.allowed) throw new ForbiddenError(decision.reason);
}

// Validation --------------------------------------------------------------------------------------

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function assertName(value: string): void {
  if (value.trim().length === 0 || value.length > 200) throw new InvalidInputError('name');
}

// Actor resolution --------------------------------------------------------------------------------

interface ActorRow {
  tenant_id: string;
  role_key: string;
}

interface GrantRow {
  tenant_id: string;
  id: string;
}

/**
 * Resolve the actor for `userId` in `workspaceId`, inside a transaction whose context names only
 * the user. Returns null unless the user, the workspace and its tenant are active and the user has
 * an active membership with one active role binding, or an unexpired support grant while still
 * holding the platform_admin role.
 */
export async function resolveActor(
  tx: Tx,
  userId: string,
  workspaceId: string,
  sessionId?: string,
): Promise<WorkspaceActor | null> {
  if (!isUuid(userId) || !isUuid(workspaceId)) return null;
  if (tx.context.userId !== userId) throw new Error('resolveActor needs the user in the transaction context');
  const member = await tx.query<ActorRow>(
    `SELECT m.tenant_id, rb.role_key
       FROM app.memberships m
       JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id
                                AND rb.revoked_at IS NULL
       JOIN app.workspaces w ON w.id = m.workspace_id AND w.tenant_id = m.tenant_id AND w.status = 'active'
       JOIN app.tenants t ON t.id = m.tenant_id AND t.status = 'active'
       JOIN app.users u ON u.id = m.user_id AND u.status = 'active'
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'`,
    [workspaceId, userId],
  );
  const row = member.rows[0];
  if (row && isWorkspaceRole(row.role_key)) {
    return { kind: 'member', userId, tenantId: row.tenant_id, workspaceId, role: row.role_key };
  }
  // Support access is bound to the live session that opened it (review finding L3).
  if (sessionId === undefined || !isUuid(sessionId)) return null;
  const grant = await tx.query<GrantRow>(
    `SELECT g.tenant_id, g.id
       FROM app.support_access_grants g
       JOIN app.platform_role_bindings p ON p.user_id = g.user_id AND p.role_key = 'platform_admin'
                                        AND p.revoked_at IS NULL
       JOIN app.users u ON u.id = g.user_id AND u.status = 'active'
       JOIN app.sessions s ON s.id = g.session_id AND s.user_id = g.user_id AND s.revoked_at IS NULL
                          AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
      WHERE g.workspace_id = $1 AND g.user_id = $2 AND g.session_id = $3
        AND g.revoked_at IS NULL AND g.expires_at > now()
      ORDER BY g.expires_at DESC
      LIMIT 1`,
    [workspaceId, userId, sessionId],
  );
  const g = grant.rows[0];
  if (!g) return null;
  // The workspace row is visible to a non-member only under its own context. The widening is undone
  // when access is refused, so no caller can continue with it (re-review finding N4).
  const before = { ...tx.context };
  await tx.setContext({ tenantId: g.tenant_id, workspaceId });
  const live = await tx.query(
    `SELECT 1 FROM app.workspaces w JOIN app.tenants t ON t.id = w.tenant_id AND t.status = 'active'
      WHERE w.id = $1 AND w.tenant_id = $2 AND w.status = 'active'`,
    [workspaceId, g.tenant_id],
  );
  if (live.rowCount !== 1) {
    await tx.resetContext(before);
    return null;
  }
  return {
    kind: 'support',
    userId,
    tenantId: g.tenant_id,
    workspaceId,
    role: 'support_readonly',
    grantId: g.id,
    sessionId,
  };
}

export interface WorkspaceAccess {
  /** From a resolved session, never from the request. */
  userId: string;
  /** From a resolved session. Required for support access, which is bound to one session. */
  sessionId?: string;
  /** The workspace the request asks for. Access is decided by `resolveActor`. */
  workspaceId: string;
  correlationId: string;
}

/**
 * Open one transaction, resolve the actor and set the tenant and workspace context from the
 * membership or support-grant row, then run `fn`. Every use of support access is audited.
 */
export function withWorkspace<T>(
  pool: Pool,
  access: WorkspaceAccess,
  fn: (tx: Tx, actor: WorkspaceActor) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  if (!isUuid(access.workspaceId)) return Promise.reject(new WorkspaceAccessDeniedError());
  return withContext(
    pool,
    { userId: access.userId },
    async (tx) => {
      const actor = await resolveActor(tx, access.userId, access.workspaceId, access.sessionId);
      if (!actor) throw new WorkspaceAccessDeniedError();
      await tx.setContext({ tenantId: actor.tenantId, workspaceId: actor.workspaceId });
      if (actor.kind === 'support') {
        await recordAudit(tx, {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          actorType: 'support',
          actorId: actor.userId,
          action: 'support.access_used',
          outcome: 'success',
          targetType: 'support_access_grant',
          targetId: actor.grantId,
          correlationId: access.correlationId,
        });
        // From here on the transaction cannot write, whatever `fn` does: support access is
        // read-only by construction, not only by each service's checks (re-review finding N1).
        await tx.query('SET TRANSACTION READ ONLY');
      }
      return fn(tx, actor);
    },
    // Support use is audited first, so the transaction starts read-write and is switched above.
    { ...options, readOnly: false },
  );
}

/**
 * Serialize administrative changes within one workspace and re-check that the actor still holds
 * the resolved role. `FOR NO KEY UPDATE` does not block the key-share locks that ordinary inserts
 * referencing the workspace take, so only concurrent administrative changes wait. Locking one row
 * first, in every such operation, rules out deadlocks between them (for example two owners demoting
 * each other) and makes the last-owner check race-free.
 */
async function lockForAdministration(tx: Tx, actor: WorkspaceActor): Promise<void> {
  if (actor.kind !== 'member') throw new ForbiddenError('support access is read-only');
  await tx.query(`SELECT 1 FROM app.workspaces WHERE id = $1 FOR NO KEY UPDATE`, [actor.workspaceId]);
  const { rows } = await tx.query<{ role_key: string }>(
    `SELECT role_key FROM app.role_bindings WHERE workspace_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [actor.workspaceId, actor.userId],
  );
  if (rows[0]?.role_key !== actor.role) throw new ConflictError('stale_role');
}

// Organizations -----------------------------------------------------------------------------------

export interface NewOrganization {
  tenantName: string;
  tenantSlug: string;
  workspaceName: string;
  workspaceSlug: string;
}

export interface CreatedOrganization {
  tenantId: string;
  workspaceId: string;
}

/** Organizations one user may own (review S3); a platform process can raise it later per user. */
export const MAX_OWNED_ORGANIZATIONS = 10;

/**
 * The caller's own organization with exactly these slugs and names, if it exists. A client that
 * retries a create whose answer it lost gets the same organization back instead of `slug_taken`,
 * which it could not tell apart from someone else's slug (review S3). The natural key is the pair of
 * slugs: the organization has no workspace yet, so a workspace-scoped action receipt cannot hold it.
 */
async function ownOrganization(
  pool: Pool,
  userId: string,
  input: NewOrganization,
): Promise<CreatedOrganization | null> {
  return withContext(pool, { userId }, async (tx) => {
    const r = await tx.query<{ tenant_id: string; workspace_id: string }>(
      `SELECT t.id AS tenant_id, w.id AS workspace_id
         FROM app.tenants t
         JOIN app.workspaces w ON w.tenant_id = t.id
         JOIN app.memberships m ON m.workspace_id = w.id AND m.user_id = $1 AND m.status = 'active'
         JOIN app.role_bindings rb ON rb.workspace_id = w.id AND rb.user_id = $1
                                  AND rb.role_key = 'owner' AND rb.revoked_at IS NULL
        WHERE t.slug = $2 AND t.name = $3 AND w.slug = $4 AND w.name = $5`,
      [userId, input.tenantSlug, input.tenantName, input.workspaceSlug, input.workspaceName],
    );
    const row = r.rows[0];
    return row ? { tenantId: row.tenant_id, workspaceId: row.workspace_id } : null;
  });
}

/**
 * Create a tenant with its first workspace; the creator becomes its owner. Whether a user may
 * create organizations at all is decided by the caller (API policy), not here. A repeat of the
 * caller's own request returns the organization it created; a user owns at most
 * MAX_OWNED_ORGANIZATIONS organizations (review S3).
 */
export async function createOrganization(
  pool: Pool,
  userId: string,
  input: NewOrganization,
  correlationId: string,
): Promise<CreatedOrganization> {
  if (!isSlug(input.tenantSlug) || !isSlug(input.workspaceSlug)) throw new InvalidInputError('slug');
  assertName(input.tenantName);
  assertName(input.workspaceName);
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  try {
    return await withContext(pool, { userId, tenantId, workspaceId }, async (tx) => {
      const user = await tx.query(`SELECT 1 FROM app.users WHERE id = $1 AND status = 'active' AND kind = 'human'`, [
        userId,
      ]);
      if (user.rowCount !== 1) throw new ForbiddenError('only active human users create organizations');
      // Serialize one user's creates, so concurrent requests cannot both pass the quota count.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`organization-create:${userId}`]);
      const owned = await tx.query<{ n: number }>(
        `SELECT count(DISTINCT rb.tenant_id)::int AS n FROM app.role_bindings rb
          WHERE rb.user_id = $1 AND rb.role_key = 'owner' AND rb.revoked_at IS NULL`,
        [userId],
      );
      if ((owned.rows[0]?.n ?? 0) >= MAX_OWNED_ORGANIZATIONS) throw new ConflictError('organization_limit');
      await tx.query(`INSERT INTO app.tenants (id, slug, name, status) VALUES ($1, $2, $3, 'active')`, [
        tenantId,
        input.tenantSlug,
        input.tenantName,
      ]);
      await tx.query(
        `INSERT INTO app.workspaces (tenant_id, id, slug, name, status) VALUES ($1, $2, $3, $4, 'active')`,
        [tenantId, workspaceId, input.workspaceSlug, input.workspaceName],
      );
      await tx.query(
        `INSERT INTO app.memberships (tenant_id, workspace_id, user_id, status) VALUES ($1, $2, $3, 'active')`,
        [tenantId, workspaceId, userId],
      );
      await tx.query(
        `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by)
         VALUES ($1, $2, $3, $4, 'owner', $4)`,
        [tenantId, workspaceId, randomUUID(), userId],
      );
      await recordAudit(tx, {
        tenantId,
        workspaceId,
        actorType: 'user',
        actorId: userId,
        action: 'workspace.created',
        outcome: 'success',
        targetType: 'workspace',
        targetId: workspaceId,
        correlationId,
      });
      await enqueue(tx, {
        tenantId,
        workspaceId,
        type: 'workspace.created.v1',
        actorType: 'user',
        actorId: userId,
        correlationId,
        aggregateType: 'workspace',
        aggregateId: workspaceId,
        aggregateVersion: 1,
        payload: { tenantId, workspaceId },
      });
      return { tenantId, workspaceId };
    });
  } catch (error) {
    const limited = error instanceof ConflictError && error.code === 'organization_limit';
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION || limited) {
      // A repeat of the caller's own create is answered with what it created, also at the limit.
      const own = await ownOrganization(pool, userId, input);
      if (own) return own;
      if (limited) throw error;
      throw new ConflictError('slug_taken');
    }
    throw error;
  }
}

// Reading -----------------------------------------------------------------------------------------

export interface MyWorkspace {
  tenantId: string;
  tenantName: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: WorkspaceRole;
}

/** The caller's active workspaces (their own memberships only). */
export function listMyWorkspaces(pool: Pool, userId: string): Promise<MyWorkspace[]> {
  return withContext(
    pool,
    { userId },
    async (tx) => {
      const { rows } = await tx.query<{
        tenant_id: string;
        tenant_name: string;
        workspace_id: string;
        workspace_name: string;
        workspace_slug: string;
        role_key: string;
      }>(
        `SELECT t.id AS tenant_id, t.name AS tenant_name, w.id AS workspace_id, w.name AS workspace_name,
                w.slug AS workspace_slug, rb.role_key
           FROM app.memberships m
           JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id
                                    AND rb.revoked_at IS NULL
           JOIN app.workspaces w ON w.id = m.workspace_id AND w.status = 'active'
           JOIN app.tenants t ON t.id = m.tenant_id AND t.status = 'active'
          WHERE m.user_id = $1 AND m.status = 'active'
          ORDER BY t.name, w.name, w.id
          LIMIT 200`,
        [userId],
      );
      return rows.flatMap((r) =>
        isWorkspaceRole(r.role_key)
          ? [
              {
                tenantId: r.tenant_id,
                tenantName: r.tenant_name,
                workspaceId: r.workspace_id,
                workspaceName: r.workspace_name,
                workspaceSlug: r.workspace_slug,
                role: r.role_key,
              },
            ]
          : [],
      );
    },
    { readOnly: true },
  );
}

export interface WorkspaceProfile {
  tenantId: string;
  workspaceId: string;
  slug: string;
  name: string;
  version: number;
}

export async function getWorkspace(tx: Tx, actor: WorkspaceActor): Promise<WorkspaceProfile> {
  ensure(authorize(actor, 'workspace.read'));
  const { rows } = await tx.query<{ tenant_id: string; id: string; slug: string; name: string; version: number }>(
    `SELECT tenant_id, id, slug, name, version FROM app.workspaces WHERE id = $1`,
    [actor.workspaceId],
  );
  const w = rows[0];
  if (!w) throw new WorkspaceAccessDeniedError();
  return { tenantId: w.tenant_id, workspaceId: w.id, slug: w.slug, name: w.name, version: w.version };
}

export interface Member {
  userId: string;
  displayName: string;
  /** Null for a deactivated member, who holds no active role. */
  role: WorkspaceRole | null;
  status: 'active' | 'deactivated';
  joinedAt: Date;
}

export interface MemberPage {
  items: Member[];
  nextCursor: string | null;
}

const MAX_PAGE = 100;

/**
 * The cursor carries the full microsecond timestamp as PostgreSQL formats it: a JS Date keeps only
 * milliseconds, and a truncated key would repeat or skip rows at the page boundary.
 */
function encodeCursor(createdAt: string, userId: string): string {
  return Buffer.from(JSON.stringify([createdAt, userId])).toString('base64url');
}

function decodeCursor(cursor: string): [string, string] {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      !Number.isNaN(Date.parse(value[0])) &&
      isUuid(value[1])
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // fall through
  }
  throw new InvalidMemberCursorError();
}

export class InvalidMemberCursorError extends Error {
  constructor() {
    super('invalid cursor');
    this.name = 'InvalidMemberCursorError';
  }
}

/** Members of the actor's workspace, keyset-paginated by join time. Email is not exposed here. */
export async function listMembers(
  tx: Tx,
  actor: WorkspaceActor,
  options: { limit: number; cursor?: string | undefined },
): Promise<MemberPage> {
  ensure(authorize(actor, 'members.read'));
  const limit = Math.min(Math.max(Math.trunc(options.limit), 1), MAX_PAGE);
  const after = options.cursor ? decodeCursor(options.cursor) : null;
  const { rows } = await tx.query<{
    user_id: string;
    display_name: string;
    role_key: string | null;
    status: 'active' | 'deactivated';
    created_at: Date;
    cursor_at: string;
  }>(
    `SELECT m.user_id, u.display_name, rb.role_key, m.status, m.created_at,
            to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM app.memberships m
       JOIN app.users u ON u.id = m.user_id
       LEFT JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id
                                     AND rb.revoked_at IS NULL
      WHERE m.workspace_id = $1
        AND ($2::timestamptz IS NULL OR (m.created_at, m.user_id) > ($2::timestamptz, $3::uuid))
      ORDER BY m.created_at, m.user_id
      LIMIT $4`,
    [actor.workspaceId, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const items = page.flatMap((r): Member[] => {
    const role = r.role_key;
    if (r.status === 'active' && !isWorkspaceRole(role)) return [];
    return [
      {
        userId: r.user_id,
        displayName: r.display_name,
        role: isWorkspaceRole(role) ? role : null,
        status: r.status,
        joinedAt: r.created_at,
      },
    ];
  });
  const last = page.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeCursor(last.cursor_at, last.user_id) : null,
  };
}

// Invitations -------------------------------------------------------------------------------------

export interface OpenInvitation {
  invitationId: string;
  email: string;
  role: WorkspaceRole;
  invitedBy: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface InvitationPage {
  items: OpenInvitation[];
  nextCursor: string | null;
}

/** Open (not accepted, revoked or expired) invitations of the workspace, oldest first. */
export async function listInvitations(
  tx: Tx,
  actor: WorkspaceActor,
  options: { limit: number; cursor?: string | undefined },
): Promise<InvitationPage> {
  ensure(authorize(actor, 'members.read'));
  const limit = Math.min(Math.max(Math.trunc(options.limit), 1), MAX_PAGE);
  const after = options.cursor ? decodeCursor(options.cursor) : null;
  const { rows } = await tx.query<{
    id: string;
    email: string;
    role_key: string;
    invited_by: string;
    created_at: Date;
    expires_at: Date;
    cursor_at: string;
  }>(
    `SELECT id, email, role_key, invited_by, created_at, expires_at,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM app.invitations
      WHERE workspace_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        AND ($2::timestamptz IS NULL OR (created_at, id) > ($2::timestamptz, $3::uuid))
      ORDER BY created_at, id
      LIMIT $4`,
    [actor.workspaceId, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const items = page.flatMap((r): OpenInvitation[] =>
    isWorkspaceRole(r.role_key)
      ? [
          {
            invitationId: r.id,
            email: r.email,
            role: r.role_key,
            invitedBy: r.invited_by,
            createdAt: r.created_at,
            expiresAt: r.expires_at,
          },
        ]
      : [],
  );
  const last = page.at(-1);
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.cursor_at, last.id) : null };
}

const INVITATION_TTL_DAYS = 7;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export interface CreatedInvitation {
  invitationId: string;
  /** Shown once to the inviter; only its SHA-256 is stored. No e-mail delivery exists in F1. */
  token: string;
  expiresAt: Date;
}

export async function createInvitation(
  tx: Tx,
  actor: WorkspaceActor,
  input: { email: string; role: WorkspaceRole },
  correlationId: string,
): Promise<CreatedInvitation> {
  ensure(authorize(actor, 'members.invite'));
  if (!isWorkspaceRole(input.role)) throw new InvalidInputError('role');
  ensure(canAssignRole(actor, input.role));
  if (!EMAIL.test(input.email) || input.email.length > 320) throw new InvalidInputError('email');
  await lockForAdministration(tx, actor);
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  try {
    const { rows } = await tx.query<{ expires_at: Date }>(
      `INSERT INTO app.invitations (tenant_id, workspace_id, id, email, role_key, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8))
       RETURNING expires_at`,
      [
        actor.tenantId,
        actor.workspaceId,
        id,
        input.email,
        input.role,
        sha256Hex(token),
        actor.userId,
        INVITATION_TTL_DAYS,
      ],
    );
    const expiresAt = rows[0]?.expires_at;
    if (!expiresAt) throw new Error('invitation insert returned no row');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'member.invited',
      outcome: 'success',
      targetType: 'invitation',
      targetId: id,
      correlationId,
      metadata: { role: input.role },
    });
    await enqueue(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      type: 'member.invited.v1',
      actorType: 'user',
      actorId: actor.userId,
      correlationId,
      aggregateType: 'invitation',
      aggregateId: id,
      aggregateVersion: 1,
      // Never the token: the outbox is readable by the worker role.
      payload: { invitationId: id, role: input.role },
    });
    return { invitationId: id, token, expiresAt };
  } catch (error) {
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION && pgConstraint(error) === 'invitations_one_open_idx') {
      throw new ConflictError('invitation_open');
    }
    throw error;
  }
}

export async function revokeInvitation(
  tx: Tx,
  actor: WorkspaceActor,
  invitationId: string,
  correlationId: string,
): Promise<void> {
  ensure(authorize(actor, 'members.invite'));
  if (!isUuid(invitationId)) throw new NotFoundError('invitation');
  await lockForAdministration(tx, actor);
  const { rows } = await tx.query<{ role_key: string; accepted_at: Date | null; revoked_at: Date | null }>(
    `SELECT role_key, accepted_at, revoked_at FROM app.invitations WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
    [actor.workspaceId, invitationId],
  );
  const inv = rows[0];
  if (!inv) throw new NotFoundError('invitation');
  if (inv.accepted_at !== null || inv.revoked_at !== null) throw new ConflictError('invitation_closed');
  if (isWorkspaceRole(inv.role_key)) ensure(canAssignRole(actor, inv.role_key));
  await tx.query(
    `UPDATE app.invitations SET revoked_at = now(), revoked_by = $3, version = version + 1
      WHERE workspace_id = $1 AND id = $2`,
    [actor.workspaceId, invitationId, actor.userId],
  );
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType: 'user',
    actorId: actor.userId,
    action: 'member.invitation_revoked',
    outcome: 'success',
    targetType: 'invitation',
    targetId: invitationId,
    correlationId,
  });
}

/**
 * Accept an invitation as the signed-in user. The invitation's e-mail must equal the user's
 * verified e-mail, so a leaked link alone does not let another account join.
 */
export async function acceptInvitation(
  pool: Pool,
  userId: string,
  token: string,
  correlationId: string,
): Promise<{ tenantId: string; workspaceId: string; role: WorkspaceRole }> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundError('invitation');
  const tokenHash = sha256Hex(token);
  const result = await withContext(pool, { userId, invitationTokenHash: tokenHash }, async (tx) => {
    const { rows } = await tx.query<{
      tenant_id: string;
      workspace_id: string;
      id: string;
      email_normalized: string;
      role_key: string;
      open: boolean;
    }>(
      `SELECT tenant_id, workspace_id, id, email_normalized, role_key,
              (accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()) AS open
         FROM app.invitations WHERE token_hash = $1`,
      [tokenHash],
    );
    const inv = rows[0];
    if (!inv) throw new NotFoundError('invitation');
    if (!inv.open) throw new ConflictError('invitation_closed');
    if (!isWorkspaceRole(inv.role_key)) throw new ConflictError('invitation_closed');
    const role = inv.role_key;
    const user = await tx.query<{ email_normalized: string | null; email_verified: boolean }>(
      `SELECT email_normalized, email_verified FROM app.users WHERE id = $1 AND status = 'active'`,
      [userId],
    );
    const u = user.rows[0];
    if (!u) throw new ForbiddenError('inactive user');
    if (!u.email_verified || u.email_normalized !== inv.email_normalized) {
      await recordSecurityEvent(tx, {
        userId,
        eventType: 'invitation.accept_rejected',
        outcome: 'denied',
        correlationId,
        metadata: { reason: 'email_mismatch' },
      });
      // Returned, not thrown, so the security event commits.
      return 'email_mismatch' as const;
    }
    await tx.setContext({ tenantId: inv.tenant_id, workspaceId: inv.workspace_id });
    // Same lock as every administrative change, so a concurrent deactivation or demotion of the
    // inviter either commits first (and is seen below) or waits for this acceptance.
    const workspace = await tx.query(
      `SELECT 1 FROM app.workspaces w JOIN app.tenants t ON t.id = w.tenant_id AND t.status = 'active'
        WHERE w.id = $1 AND w.status = 'active'
        FOR NO KEY UPDATE OF w`,
      [inv.workspace_id],
    );
    // Nobody joins a suspended or deleted workspace; the invitation stays as it is.
    if (workspace.rowCount !== 1) throw new ConflictError('invitation_closed');
    if (!(await inviterMayStillGrant(tx, inv.tenant_id, inv.workspace_id, inv.id, role))) {
      await tx.query(
        `UPDATE app.invitations SET revoked_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [inv.workspace_id, inv.id],
      );
      await recordAudit(tx, {
        tenantId: inv.tenant_id,
        workspaceId: inv.workspace_id,
        actorType: 'system',
        actorId: null,
        action: 'member.invitation_revoked',
        outcome: 'success',
        targetType: 'invitation',
        targetId: inv.id,
        correlationId,
        metadata: { reason: 'inviter_lost_authority' },
      });
      await recordSecurityEvent(tx, {
        userId,
        eventType: 'invitation.accept_rejected',
        outcome: 'denied',
        correlationId,
        metadata: { reason: 'inviter_lost_authority' },
      });
      // Returned, not thrown, so the revocation and both events commit.
      return 'inviter_lost_authority' as const;
    }
    const existing = await tx.query(`SELECT 1 FROM app.memberships WHERE workspace_id = $1 AND user_id = $2`, [
      inv.workspace_id,
      userId,
    ]);
    if (existing.rowCount !== 0) throw new ConflictError('already_member');
    const claimed = await tx.query(
      `UPDATE app.invitations SET accepted_at = now(), accepted_by = $3, version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [inv.workspace_id, inv.id, userId],
    );
    if (claimed.rowCount !== 1) throw new ConflictError('invitation_closed');
    await tx.query(
      `INSERT INTO app.memberships (tenant_id, workspace_id, user_id, status) VALUES ($1, $2, $3, 'active')`,
      [inv.tenant_id, inv.workspace_id, userId],
    );
    await tx.query(
      `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by)
       SELECT $1, $2, $3, $4, $5, invited_by FROM app.invitations WHERE workspace_id = $2 AND id = $6`,
      [inv.tenant_id, inv.workspace_id, randomUUID(), userId, role, inv.id],
    );
    await recordAudit(tx, {
      tenantId: inv.tenant_id,
      workspaceId: inv.workspace_id,
      actorType: 'user',
      actorId: userId,
      action: 'member.joined',
      outcome: 'success',
      targetType: 'invitation',
      targetId: inv.id,
      correlationId,
      metadata: { role },
    });
    await enqueue(tx, {
      tenantId: inv.tenant_id,
      workspaceId: inv.workspace_id,
      type: 'member.joined.v1',
      actorType: 'user',
      actorId: userId,
      correlationId,
      aggregateType: 'membership',
      aggregateId: userId,
      payload: { userId, role },
    });
    return { tenantId: inv.tenant_id, workspaceId: inv.workspace_id, role };
  });
  if (result === 'email_mismatch') throw new ConflictError('email_mismatch');
  if (result === 'inviter_lost_authority') throw new ConflictError('invitation_closed');
  return result;
}

/**
 * An invitation carries the inviter's authority only while the inviter still holds it: an active
 * user with an active membership whose current role may still invite and may grant `role`. Without this check a member
 * who was removed could re-enter through an invitation they created earlier.
 */
async function inviterMayStillGrant(
  tx: Tx,
  tenantId: string,
  workspaceId: string,
  invitationId: string,
  role: WorkspaceRole,
): Promise<boolean> {
  const { rows } = await tx.query<{ invited_by: string; role_key: string }>(
    `SELECT i.invited_by, rb.role_key
       FROM app.invitations i
       JOIN app.memberships m ON m.workspace_id = i.workspace_id AND m.user_id = i.invited_by AND m.status = 'active'
       JOIN app.role_bindings rb ON rb.workspace_id = i.workspace_id AND rb.user_id = i.invited_by
                                AND rb.revoked_at IS NULL
       JOIN app.users u ON u.id = i.invited_by AND u.status = 'active'
      WHERE i.workspace_id = $1 AND i.id = $2`,
    [workspaceId, invitationId],
  );
  const row = rows[0];
  if (!row || !isWorkspaceRole(row.role_key)) return false;
  const inviter: WorkspaceActor = { kind: 'member', userId: row.invited_by, tenantId, workspaceId, role: row.role_key };
  return authorize(inviter, 'members.invite').allowed && canAssignRole(inviter, role).allowed;
}

/**
 * Revoke the open invitations `memberUserId` created that their new role (null after deactivation)
 * can no longer grant. Runs under `lockForAdministration`. Returns how many were revoked.
 */
async function revokeInvitationsBeyondAuthority(
  tx: Tx,
  actor: WorkspaceActor,
  memberUserId: string,
  newRole: WorkspaceRole | null,
): Promise<number> {
  const { rows } = await tx.query<{ id: string; role_key: string }>(
    `SELECT id, role_key FROM app.invitations
      WHERE workspace_id = $1 AND invited_by = $2 AND accepted_at IS NULL AND revoked_at IS NULL
      FOR UPDATE`,
    [actor.workspaceId, memberUserId],
  );
  const holder: WorkspaceActor | null =
    newRole === null
      ? null
      : {
          kind: 'member',
          userId: memberUserId,
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          role: newRole,
        };
  const ids = rows
    .filter(
      (r) =>
        holder === null ||
        !isWorkspaceRole(r.role_key) ||
        !authorize(holder, 'members.invite').allowed ||
        !canAssignRole(holder, r.role_key).allowed,
    )
    .map((r) => r.id);
  if (ids.length === 0) return 0;
  await tx.query(
    `UPDATE app.invitations SET revoked_at = now(), revoked_by = $3, version = version + 1
      WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [actor.workspaceId, ids, actor.userId],
  );
  return ids.length;
}

// Member administration ---------------------------------------------------------------------------

interface TargetRow {
  role_key: string;
  binding_id: string;
}

async function lockTarget(tx: Tx, actor: WorkspaceActor, memberUserId: string): Promise<TargetRow> {
  if (!isUuid(memberUserId)) throw new NotFoundError('member');
  const { rows } = await tx.query<TargetRow>(
    `SELECT rb.role_key, rb.id AS binding_id
       FROM app.memberships m
       JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id
                                AND rb.revoked_at IS NULL
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'
      FOR UPDATE OF m, rb`,
    [actor.workspaceId, memberUserId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError('member');
  return row;
}

/** Called under `lockForAdministration`, so the count cannot change before commit. */
async function assertAnotherOwner(tx: Tx, workspaceId: string, leavingUserId: string): Promise<void> {
  const { rows } = await tx.query<{ user_id: string }>(
    `SELECT rb.user_id FROM app.role_bindings rb
       JOIN app.memberships m ON m.workspace_id = rb.workspace_id AND m.user_id = rb.user_id AND m.status = 'active'
      WHERE rb.workspace_id = $1 AND rb.role_key = 'owner' AND rb.revoked_at IS NULL
      ORDER BY rb.user_id`,
    [workspaceId],
  );
  if (!rows.some((r) => r.user_id !== leavingUserId)) throw new ConflictError('last_owner');
}

export async function changeMemberRole(
  tx: Tx,
  actor: WorkspaceActor,
  memberUserId: string,
  newRole: WorkspaceRole,
  correlationId: string,
): Promise<void> {
  ensure(authorize(actor, 'members.update_role'));
  if (!isWorkspaceRole(newRole)) throw new InvalidInputError('role');
  await lockForAdministration(tx, actor);
  const target = await lockTarget(tx, actor, memberUserId);
  if (!isWorkspaceRole(target.role_key)) throw new NotFoundError('member');
  ensure(canManageMember(actor, memberUserId, target.role_key));
  ensure(canAssignRole(actor, newRole));
  if (target.role_key === newRole) return;
  if (target.role_key === 'owner') await assertAnotherOwner(tx, actor.workspaceId, memberUserId);
  await tx.query(
    `UPDATE app.role_bindings SET revoked_at = now(), revoked_by = $3 WHERE workspace_id = $1 AND id = $2`,
    [actor.workspaceId, target.binding_id, actor.userId],
  );
  await tx.query(
    `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actor.tenantId, actor.workspaceId, randomUUID(), memberUserId, newRole, actor.userId],
  );
  const invitationsRevoked = await revokeInvitationsBeyondAuthority(tx, actor, memberUserId, newRole);
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType: 'user',
    actorId: actor.userId,
    action: 'member.role_changed',
    outcome: 'success',
    targetType: 'user',
    targetId: memberUserId,
    correlationId,
    metadata: { from: target.role_key, to: newRole, invitationsRevoked },
  });
  await enqueue(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    type: 'member.role_changed.v1',
    actorType: 'user',
    actorId: actor.userId,
    correlationId,
    aggregateType: 'membership',
    aggregateId: memberUserId,
    payload: { userId: memberUserId, from: target.role_key, to: newRole },
  });
}

export async function deactivateMember(
  tx: Tx,
  actor: WorkspaceActor,
  memberUserId: string,
  correlationId: string,
): Promise<void> {
  ensure(authorize(actor, 'members.deactivate'));
  await lockForAdministration(tx, actor);
  const target = await lockTarget(tx, actor, memberUserId);
  if (!isWorkspaceRole(target.role_key)) throw new NotFoundError('member');
  ensure(canManageMember(actor, memberUserId, target.role_key));
  if (target.role_key === 'owner') await assertAnotherOwner(tx, actor.workspaceId, memberUserId);
  await tx.query(
    `UPDATE app.role_bindings SET revoked_at = now(), revoked_by = $3 WHERE workspace_id = $1 AND id = $2`,
    [actor.workspaceId, target.binding_id, actor.userId],
  );
  await tx.query(
    `UPDATE app.memberships SET status = 'deactivated', deactivated_at = now(), updated_at = now(),
            version = version + 1
      WHERE workspace_id = $1 AND user_id = $2`,
    [actor.workspaceId, memberUserId],
  );
  const invitationsRevoked = await revokeInvitationsBeyondAuthority(tx, actor, memberUserId, null);
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    actorType: 'user',
    actorId: actor.userId,
    action: 'member.deactivated',
    outcome: 'success',
    targetType: 'user',
    targetId: memberUserId,
    correlationId,
    metadata: { role: target.role_key, invitationsRevoked },
  });
  await enqueue(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    type: 'member.deactivated.v1',
    actorType: 'user',
    actorId: actor.userId,
    correlationId,
    aggregateType: 'membership',
    aggregateId: memberUserId,
    payload: { userId: memberUserId },
  });
}

// Support access ----------------------------------------------------------------------------------

export const SUPPORT_ACCESS_MAX_MINUTES = 240;

export interface SupportAccessRequest {
  /** From a resolved session. */
  userId: string;
  /** From a resolved session: the grant is usable only from this session. */
  sessionId: string;
  /** From a resolved session: platform_admin binding is re-checked here in the transaction. */
  hasRecentMfa: boolean;
  workspaceId: string;
  reason: string;
  minutes: number;
}

/**
 * Open read-only support access for a platform admin. Requires a recent MFA step-up (fails closed
 * while real MFA is BLOCKED, ADR-0014), a written reason and at most four hours. Audited in the
 * workspace and as a platform security event.
 */
export async function openSupportAccess(
  pool: Pool,
  request: SupportAccessRequest,
  correlationId: string,
): Promise<{ grantId: string; expiresAt: Date }> {
  if (!isUuid(request.workspaceId)) throw new WorkspaceAccessDeniedError();
  const reason = request.reason.trim();
  if (reason.length < 20 || reason.length > 1000) throw new InvalidInputError('reason');
  if (!Number.isInteger(request.minutes) || request.minutes < 1 || request.minutes > SUPPORT_ACCESS_MAX_MINUTES) {
    throw new InvalidInputError('minutes');
  }
  const result = await withContext(pool, { userId: request.userId }, async (tx) => {
    const admin = await tx.query(
      `SELECT 1 FROM app.platform_role_bindings p JOIN app.users u ON u.id = p.user_id AND u.status = 'active'
        WHERE p.user_id = $1 AND p.role_key = 'platform_admin' AND p.revoked_at IS NULL`,
      [request.userId],
    );
    // Denials are returned, not thrown, so their security event commits.
    const deny = async (why: string): Promise<{ denied: string }> => {
      await recordSecurityEvent(tx, {
        userId: request.userId,
        eventType: 'support_access.open_denied',
        outcome: 'denied',
        correlationId,
        metadata: { reason: why },
      });
      return { denied: why };
    };
    if (admin.rowCount !== 1) return deny('not a platform admin');
    if (!request.hasRecentMfa) return deny('mfa step-up required');
    // Only now, after the platform check, may the transaction look at the requested workspace.
    await tx.setContext({ workspaceId: request.workspaceId });
    const ws = await tx.query<{ tenant_id: string }>(
      `SELECT tenant_id FROM app.workspaces WHERE id = $1 AND status = 'active'`,
      [request.workspaceId],
    );
    const tenantId = ws.rows[0]?.tenant_id;
    if (!tenantId) throw new WorkspaceAccessDeniedError();
    await tx.setContext({ tenantId });
    // The tenant row becomes visible only under its own context.
    const tenant = await tx.query(`SELECT 1 FROM app.tenants WHERE id = $1 AND status = 'active'`, [tenantId]);
    if (tenant.rowCount !== 1) throw new WorkspaceAccessDeniedError();
    const grantId = randomUUID();
    const { rows } = await tx.query<{ expires_at: Date }>(
      `INSERT INTO app.support_access_grants (tenant_id, workspace_id, id, user_id, role_key, reason, expires_at,
         correlation_id,
         session_id)
       VALUES ($1, $2, $3, $4, 'support_readonly', $5, now() + make_interval(mins => $6), $7, $8)
       RETURNING expires_at`,
      [
        tenantId,
        request.workspaceId,
        grantId,
        request.userId,
        reason,
        request.minutes,
        correlationId,
        request.sessionId,
      ],
    );
    const expiresAt = rows[0]?.expires_at;
    if (!expiresAt) throw new Error('grant insert returned no row');
    await recordAudit(tx, {
      tenantId,
      workspaceId: request.workspaceId,
      actorType: 'support',
      actorId: request.userId,
      action: 'support.access_opened',
      outcome: 'success',
      targetType: 'support_access_grant',
      targetId: grantId,
      correlationId,
      metadata: { minutes: request.minutes },
    });
    await recordSecurityEvent(tx, {
      userId: request.userId,
      eventType: 'support_access.opened',
      outcome: 'success',
      correlationId,
      metadata: { workspaceId: request.workspaceId, grantId, minutes: request.minutes },
    });
    return { grantId, expiresAt };
  });
  if ('denied' in result) throw new ForbiddenError(result.denied, true);
  return result;
}

/**
 * End a support grant early. Only the admin who holds it can revoke it here; it also ends with its
 * session. Idempotent for an already closed grant; unknown or foreign grants are not found.
 */
export async function revokeSupportAccess(
  pool: Pool,
  request: { userId: string; grantId: string },
  correlationId: string,
): Promise<void> {
  if (!isUuid(request.grantId)) throw new NotFoundError('support access grant');
  await withContext(pool, { userId: request.userId }, async (tx) => {
    const { rows } = await tx.query<{ tenant_id: string; workspace_id: string; open: boolean }>(
      `SELECT tenant_id, workspace_id, (revoked_at IS NULL AND expires_at > now()) AS open
         FROM app.support_access_grants WHERE id = $1 AND user_id = $2`,
      [request.grantId, request.userId],
    );
    const g = rows[0];
    if (!g) throw new NotFoundError('support access grant');
    if (!g.open) return;
    await tx.setContext({ tenantId: g.tenant_id, workspaceId: g.workspace_id });
    await tx.query(
      `UPDATE app.support_access_grants SET revoked_at = now()
        WHERE workspace_id = $1 AND id = $2 AND revoked_at IS NULL`,
      [g.workspace_id, request.grantId],
    );
    await recordAudit(tx, {
      tenantId: g.tenant_id,
      workspaceId: g.workspace_id,
      actorType: 'support',
      actorId: request.userId,
      action: 'support.access_revoked',
      outcome: 'success',
      targetType: 'support_access_grant',
      targetId: request.grantId,
      correlationId,
    });
    await recordSecurityEvent(tx, {
      userId: request.userId,
      eventType: 'support_access.revoked',
      outcome: 'success',
      correlationId,
      metadata: { workspaceId: g.workspace_id, grantId: request.grantId },
    });
  });
}

/**
 * Close open support grants of `userId` so the grant records match reality (re-review findings N8,
 * I-4). With `sessionId`, the grants of that session; without it, every open grant whose session is
 * no longer live (revoked, idle or past its absolute expiry), so a new login, logout or revoke-all
 * also closes grants of sessions that ended some other way. The grants are already unusable once
 * their session is gone; this only records the end. At most 50 per call (four-hour grants).
 */
export async function closeSupportGrantsForSessions(
  pool: Pool,
  request: { userId: string; sessionId?: string },
  correlationId: string,
): Promise<number> {
  return withContext(pool, { userId: request.userId }, async (tx) => {
    const { rows } = await tx.query<{ tenant_id: string; workspace_id: string; id: string }>(
      `SELECT g.tenant_id, g.workspace_id, g.id FROM app.support_access_grants g
        WHERE g.user_id = $1 AND g.revoked_at IS NULL AND g.expires_at > now()
          AND CASE WHEN $2::uuid IS NOT NULL THEN g.session_id = $2::uuid
                   ELSE NOT EXISTS (SELECT 1 FROM app.sessions s
                                     WHERE s.id = g.session_id AND s.revoked_at IS NULL
                                       AND s.idle_expires_at > now() AND s.absolute_expires_at > now())
              END
        ORDER BY g.expires_at
        LIMIT 50`,
      [request.userId, request.sessionId ?? null],
    );
    let closed = 0;
    for (const g of rows) {
      await tx.setContext({ tenantId: g.tenant_id, workspaceId: g.workspace_id });
      const updated = await tx.query(
        `UPDATE app.support_access_grants SET revoked_at = now()
          WHERE workspace_id = $1 AND id = $2 AND revoked_at IS NULL`,
        [g.workspace_id, g.id],
      );
      // A concurrent revoke already recorded the end (I-4b): no second audit row.
      if (updated.rowCount !== 1) continue;
      closed += 1;
      await recordSecurityEvent(tx, {
        userId: request.userId,
        eventType: 'support_access.revoked',
        outcome: 'success',
        correlationId,
        metadata: { workspaceId: g.workspace_id, grantId: g.id, reason: 'session_ended' },
      });
      await recordAudit(tx, {
        tenantId: g.tenant_id,
        workspaceId: g.workspace_id,
        actorType: 'support',
        actorId: request.userId,
        action: 'support.access_revoked',
        outcome: 'success',
        targetType: 'support_access_grant',
        targetId: g.id,
        correlationId,
        metadata: { reason: 'session_ended' },
      });
    }
    return closed;
  });
}
