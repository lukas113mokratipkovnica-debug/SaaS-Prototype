import type { WorkspaceActor, WorkspaceRole } from '@saas/authorization';
import { forbidden } from './errors.js';

/**
 * Module permission scopes for the F3 modules (ADR-0030).
 *
 * F1's core/authorization owns the workspace catalog (members, audit, workspace profile). Module
 * scopes belong to the module manifests, which the Phase 02 Module Engine will register and grant
 * per installation. Until that engine exists this table is the single, deny-by-default source for
 * module scopes; it is keyed by the same F1 roles, so no second role model is introduced.
 * Replacement path: the Module SDK reads these scopes from each manifest (modules/<x>/src/manifest.ts).
 */
export const MODULE_PERMISSIONS = {
  'operations.configure': 'Change operations settings, opening hours and bookable resources',
  'catalog.read': 'Read active catalogue items',
  'catalog.manage': 'Create and change catalogue items and prices',
  'customers.read': 'Read customer profiles',
  'customers.manage': 'Create and change customer profiles',
  'customers.notes': 'Write and read internal notes about customers and bookings',
  'inventory.read': 'Read stock levels, movements and replenishment suggestions',
  'inventory.manage': 'Record receipts, adjustments and corrections',
  'orders.read': 'Read all orders of the workspace (operational queue)',
  'orders.manage': 'Create orders for customers and move orders through their lifecycle',
  'orders.place_own': 'Place orders as the signed-in customer',
  'orders.read_own': 'Read own orders as the signed-in customer',
  'bookings.read': 'Read the whole booking calendar',
  'bookings.manage': 'Book, reschedule, cancel and complete appointments for customers',
  'bookings.book_own': 'Book, reschedule and cancel own appointments as the signed-in customer',
  'bookings.read_own': 'Read own appointments as the signed-in customer',
  'notifications.read_own': 'Read own in-app notifications',
  'staff.read': 'Read the employee list and the team shift roster',
  'staff.manage': 'Create and change employees, plan, move and cancel shifts',
  'tasks.read': 'Read the task board',
  'tasks.manage': 'Create, assign and cancel any task',
  'tasks.work': 'Start, finish and reopen tasks assigned to yourself',
  'conversations.handle': 'Read the web chat inbox, take over and answer conversations',
  'conversations.start_own': 'Start web chat conversations as the signed-in customer',
  'conversations.read_own': 'Read and answer own web chat conversations as the signed-in customer',
  'overview.read': 'Read the operational overview (counts only, no personal data)',
} as const;
export type ModulePermission = keyof typeof MODULE_PERMISSIONS;

const STAFF_OPERATIONS: readonly ModulePermission[] = [
  'catalog.read',
  'customers.read',
  'customers.notes',
  'inventory.read',
  'orders.read',
  'orders.manage',
  'bookings.read',
  'bookings.manage',
  'notifications.read_own',
  'staff.read',
  'tasks.read',
  'tasks.work',
  'conversations.handle',
];
const LEADS: readonly ModulePermission[] = ['tasks.manage', 'overview.read'];

type ActorRole = WorkspaceRole | 'support_readonly';

export const MODULE_ROLE_PERMISSIONS: Readonly<Record<ActorRole, readonly ModulePermission[]>> = {
  owner: [
    ...STAFF_OPERATIONS,
    ...LEADS,
    'operations.configure',
    'catalog.manage',
    'customers.manage',
    'inventory.manage',
    'staff.manage',
  ],
  manager: [
    ...STAFF_OPERATIONS,
    ...LEADS,
    'operations.configure',
    'catalog.manage',
    'customers.manage',
    'inventory.manage',
    'staff.manage',
  ],
  shift_lead: [...STAFF_OPERATIONS, ...LEADS, 'customers.manage', 'inventory.manage'],
  operator: STAFF_OPERATIONS,
  customer: [
    'catalog.read',
    'orders.place_own',
    'orders.read_own',
    'bookings.book_own',
    'bookings.read_own',
    'notifications.read_own',
    'conversations.start_own',
    'conversations.read_own',
  ],
  // AI/service identities get nothing beyond reading the catalogue until F4 tool policies exist.
  service_agent: ['catalog.read'],
  // Support is read-only and never sees notes or customer conversations.
  support_readonly: [
    'catalog.read',
    'customers.read',
    'inventory.read',
    'orders.read',
    'bookings.read',
    'staff.read',
    'tasks.read',
    'overview.read',
  ],
};

export function hasModulePermission(actor: WorkspaceActor, permission: ModulePermission): boolean {
  return MODULE_ROLE_PERMISSIONS[actor.role].includes(permission);
}

/** Throws `forbidden` unless the actor's role grants the permission. */
export function requirePermission(actor: WorkspaceActor, permission: ModulePermission): void {
  if (!hasModulePermission(actor, permission)) {
    throw forbidden('permission_denied', `role ${actor.role} lacks ${permission}`);
  }
}

/** Like requirePermission, for "either of" checks (e.g. staff scope or own scope). */
export function requireAnyPermission(
  actor: WorkspaceActor,
  permissions: readonly ModulePermission[],
): ModulePermission {
  const granted = permissions.find((p) => hasModulePermission(actor, p));
  if (granted === undefined) {
    throw forbidden('permission_denied', `role ${actor.role} lacks ${permissions.join(' or ')}`);
  }
  return granted;
}
