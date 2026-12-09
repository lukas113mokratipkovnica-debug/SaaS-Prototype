/**
 * Authorization catalog and decisions (ADR-0015). Pure code, no I/O.
 *
 * The catalog here is the source of truth. The database copy (app.roles, app.permissions,
 * app.role_permissions) must be equal; tests/integration/catalog.test.ts enforces it.
 * Anything not listed is denied.
 */

/** Bump when the catalog or a decision rule changes; recorded with every audit event. */
export const POLICY_VERSION = '2026-12-09.1';

export const PERMISSIONS = {
  'workspace.read': { scope: 'workspace', description: 'Read the workspace profile' },
  'workspace.update': { scope: 'workspace', description: 'Change the workspace profile' },
  'members.read': { scope: 'workspace', description: 'List members, their roles and open invitations' },
  'members.invite': { scope: 'workspace', description: 'Create and revoke invitations' },
  'members.update_role': { scope: 'workspace', description: 'Change the role of another member' },
  'members.deactivate': { scope: 'workspace', description: 'Deactivate another member' },
  'audit.read': { scope: 'workspace', description: 'Read the workspace audit log' },
  'platform.support_access.grant': {
    scope: 'platform',
    description: 'Open time-boxed, read-only support access to a workspace',
  },
} as const;
export type Permission = keyof typeof PERMISSIONS;

export const ROLES = {
  owner: {
    scope: 'workspace',
    assignable: true,
    rank: 100,
    description: 'Accountable for the workspace; manages members and settings',
    permissions: [
      'workspace.read',
      'workspace.update',
      'members.read',
      'members.invite',
      'members.update_role',
      'members.deactivate',
      'audit.read',
    ],
  },
  manager: {
    scope: 'workspace',
    assignable: true,
    rank: 80,
    description: 'Manages members below manager level',
    permissions: ['workspace.read', 'members.read', 'members.invite', 'members.update_role', 'members.deactivate'],
  },
  shift_lead: {
    scope: 'workspace',
    assignable: true,
    rank: 60,
    description: 'Leads a shift; sees the team',
    permissions: ['workspace.read', 'members.read'],
  },
  operator: {
    scope: 'workspace',
    assignable: true,
    rank: 40,
    description: 'Performs operational work',
    permissions: ['workspace.read'],
  },
  service_agent: {
    scope: 'workspace',
    assignable: true,
    rank: 30,
    description: 'Service or AI workforce identity; never administrative',
    permissions: ['workspace.read'],
  },
  customer: {
    scope: 'workspace',
    assignable: true,
    rank: 20,
    description: 'Customer of the workspace (B2B2C)',
    permissions: ['workspace.read'],
  },
  support_readonly: {
    scope: 'workspace',
    assignable: false,
    rank: 0,
    description: 'Time-boxed platform support access; read-only',
    permissions: ['workspace.read', 'members.read', 'audit.read'],
  },
  platform_admin: {
    scope: 'platform',
    assignable: false,
    rank: 0,
    description: 'Platform operator; no tenant data access without a support grant',
    permissions: ['platform.support_access.grant'],
  },
} as const satisfies Record<
  string,
  { scope: string; assignable: boolean; rank: number; description: string; permissions: readonly Permission[] }
>;
export type Role = keyof typeof ROLES;
export type WorkspaceRole = Exclude<Role, 'platform_admin' | 'support_readonly'>;

export const WORKSPACE_ROLES = (Object.keys(ROLES) as Role[]).filter(
  (role): role is WorkspaceRole => ROLES[role].scope === 'workspace' && ROLES[role].assignable,
);

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && Object.hasOwn(ROLES, value);
}

export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return isRole(value) && (WORKSPACE_ROLES as readonly string[]).includes(value);
}

/** The acting principal inside one workspace, as resolved by the server (never from a request). */
export type WorkspaceActor =
  | { kind: 'member'; userId: string; tenantId: string; workspaceId: string; role: WorkspaceRole }
  | {
      kind: 'support';
      userId: string;
      tenantId: string;
      workspaceId: string;
      role: 'support_readonly';
      grantId: string;
      /**
       * The session the grant is bound to. Callers that open a new workspace transaction for this
       * actor pass it on; `withWorkspace` re-resolves the actor (`resolveActor`), which checks it
       * against the grant and a live session, so a forged value only fails closed. RLS does not check
       * the binding: never build an actor from, or accept one as, untrusted input (review I-E).
       */
      sessionId: string;
    };

export type Decision = { allowed: true } | { allowed: false; reason: string };

const ALLOW: Decision = { allowed: true };
const deny = (reason: string): Decision => ({ allowed: false, reason });

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return (ROLES[role].permissions as readonly Permission[]).includes(permission);
}

/** Deny-by-default permission check for a workspace actor. */
export function authorize(actor: WorkspaceActor | null, permission: Permission): Decision {
  if (actor === null) return deny('no membership in this workspace');
  if (PERMISSIONS[permission].scope !== 'workspace') return deny('platform permission in workspace scope');
  return roleHasPermission(actor.role, permission) ? ALLOW : deny(`role ${actor.role} lacks ${permission}`);
}

/**
 * May `actor` give `targetRole` to someone (invite or role change)? Only to roles ranked below
 * their own; owners may also grant owner. Support access never grants anything.
 */
export function canAssignRole(actor: WorkspaceActor, targetRole: WorkspaceRole): Decision {
  if (actor.kind !== 'member') return deny('support access is read-only');
  const actorRank = ROLES[actor.role].rank;
  const targetRank = ROLES[targetRole].rank;
  if (targetRank < actorRank || (actor.role === 'owner' && targetRole === 'owner')) return ALLOW;
  return deny(`role ${actor.role} cannot assign ${targetRole}`);
}

/**
 * May `actor` change or deactivate a member who currently has `memberRole`? Only members ranked
 * below the actor; owners may manage other owners. Nobody manages themselves through this path.
 */
export function canManageMember(actor: WorkspaceActor, memberUserId: string, memberRole: WorkspaceRole): Decision {
  if (actor.kind !== 'member') return deny('support access is read-only');
  if (actor.userId === memberUserId) return deny('members cannot change their own role or status');
  const actorRank = ROLES[actor.role].rank;
  if (ROLES[memberRole].rank < actorRank || (actor.role === 'owner' && memberRole === 'owner')) return ALLOW;
  return deny(`role ${actor.role} cannot manage a ${memberRole}`);
}
