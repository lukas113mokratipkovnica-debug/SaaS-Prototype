import type { Role } from '@saas/authorization';
import { ROLES } from '@saas/authorization';

/**
 * Roles a module permission can be granted to: every workspace-scoped role of the F1 catalog
 * (`core/authorization`), including `support_readonly`, which applies only through an audited
 * support grant. There is no second role model: ranks and names come from F1.
 */
export const GRANTABLE_ROLES = (Object.keys(ROLES) as Role[]).filter((r) => ROLES[r].scope === 'workspace');
export type GrantableRole = Exclude<Role, 'platform_admin'>;

/** Staff roles: members who work in the business, ranked at or above `operator`. */
export const STAFF_ROLES = GRANTABLE_ROLES.filter(
  (r) => ROLES[r].rank >= ROLES.operator.rank && r !== 'support_readonly',
) as GrantableRole[];
export type StaffRole = 'owner' | 'manager' | 'shift_lead' | 'operator';

export function isGrantableRole(value: string): value is GrantableRole {
  return (GRANTABLE_ROLES as readonly string[]).includes(value);
}

export function rankOf(role: GrantableRole): number {
  return ROLES[role].rank;
}
