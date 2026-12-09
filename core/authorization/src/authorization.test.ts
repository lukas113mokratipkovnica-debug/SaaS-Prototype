import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLES,
  WORKSPACE_ROLES,
  authorize,
  canAssignRole,
  canManageMember,
  isWorkspaceRole,
  type Permission,
  type WorkspaceActor,
  type WorkspaceRole,
} from './index.js';

const ids = { tenantId: 't', workspaceId: 'w' };
const member = (role: WorkspaceRole, userId = 'actor'): WorkspaceActor => ({ kind: 'member', userId, role, ...ids });
const support: WorkspaceActor = {
  kind: 'support',
  userId: 's',
  role: 'support_readonly',
  grantId: 'g',
  sessionId: 'x',
  ...ids,
};

describe('authorize', () => {
  it('denies without a resolved actor', () => {
    expect(authorize(null, 'workspace.read').allowed).toBe(false);
  });

  it('allows exactly the catalog permissions for every workspace role', () => {
    for (const role of WORKSPACE_ROLES) {
      for (const permission of Object.keys(PERMISSIONS) as Permission[]) {
        const expected =
          PERMISSIONS[permission].scope === 'workspace' &&
          (ROLES[role].permissions as readonly string[]).includes(permission);
        expect({ role, permission, allowed: authorize(member(role), permission).allowed }).toEqual({
          role,
          permission,
          allowed: expected,
        });
      }
    }
  });

  it('never grants platform permissions in a workspace', () => {
    for (const role of WORKSPACE_ROLES) {
      expect(authorize(member(role), 'platform.support_access.grant').allowed).toBe(false);
    }
  });

  it('gives support access read permissions only', () => {
    expect(authorize(support, 'members.read').allowed).toBe(true);
    expect(authorize(support, 'audit.read').allowed).toBe(true);
    for (const write of ['workspace.update', 'members.invite', 'members.update_role', 'members.deactivate'] as const) {
      expect(authorize(support, write).allowed).toBe(false);
    }
  });

  it('gives non-administrative roles no member management', () => {
    for (const role of ['shift_lead', 'operator', 'service_agent', 'customer'] as const) {
      expect(authorize(member(role), 'members.invite').allowed).toBe(false);
      expect(authorize(member(role), 'members.update_role').allowed).toBe(false);
    }
  });
});

describe('role assignment and member management', () => {
  it('lets managers assign only roles below manager', () => {
    expect(canAssignRole(member('manager'), 'shift_lead').allowed).toBe(true);
    expect(canAssignRole(member('manager'), 'manager').allowed).toBe(false);
    expect(canAssignRole(member('manager'), 'owner').allowed).toBe(false);
  });

  it('lets owners assign any workspace role, including owner', () => {
    for (const role of WORKSPACE_ROLES) expect(canAssignRole(member('owner'), role).allowed).toBe(true);
  });

  it('never lets support access assign or manage', () => {
    expect(canAssignRole(support, 'customer').allowed).toBe(false);
    expect(canManageMember(support, 'x', 'customer').allowed).toBe(false);
  });

  it('protects equal and higher ranks and the actor themself', () => {
    expect(canManageMember(member('manager'), 'x', 'operator').allowed).toBe(true);
    expect(canManageMember(member('manager'), 'x', 'manager').allowed).toBe(false);
    expect(canManageMember(member('manager'), 'x', 'owner').allowed).toBe(false);
    expect(canManageMember(member('owner'), 'x', 'owner').allowed).toBe(true);
    expect(canManageMember(member('owner', 'me'), 'me', 'owner').allowed).toBe(false);
  });

  it('recognises only assignable workspace roles', () => {
    expect(isWorkspaceRole('owner')).toBe(true);
    expect(isWorkspaceRole('support_readonly')).toBe(false);
    expect(isWorkspaceRole('platform_admin')).toBe(false);
    expect(isWorkspaceRole('__proto__')).toBe(false);
  });
});
