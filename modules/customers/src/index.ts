import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  forbidden,
  hasModulePermission,
  notFound,
  oneOf,
  recordEffect,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';

/** Customer Profiles (#08): the single source of truth for who a customer is in a workspace. */
export const MODULE_ID = 'mod.customer-profiles';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Customer Profiles',
  kind: 'horizontal',
  dependsOn: [],
  permissions: ['customers.read', 'customers.manage', 'customers.notes'],
  ownsTables: ['app.customer_profiles', 'app.customer_notes'],
  emits: ['customer.created.v1', 'customer.updated.v1', 'customer.note_added.v1'],
  blockedOn: ['F2 module registry/entitlements (EntitlementGate adapter)', 'F1 apps/api routes'],
};

export interface CustomerProfile {
  id: string;
  userId: string | null;
  displayName: string;
  email: string | null;
  phone: string | null;
  reminderConsent: boolean;
  status: 'active' | 'archived';
  version: number;
}

interface ProfileRow {
  id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  phone: string | null;
  reminder_consent: boolean;
  status: 'active' | 'archived';
  version: number;
}

const COLUMNS = 'id, user_id, display_name, email, phone, reminder_consent, status, version';

function toProfile(r: ProfileRow): CustomerProfile {
  return {
    id: r.id,
    userId: r.user_id,
    displayName: r.display_name,
    email: r.email,
    phone: r.phone,
    reminderConsent: r.reminder_consent,
    status: r.status,
    version: r.version,
  };
}

const EMAIL = /^[^@\s]+@[^@\s]+$/;
const PHONE = /^\+?[0-9 ()-]{5,32}$/;

export interface ProfileInput {
  displayName: string;
  email?: string | null;
  phone?: string | null;
  reminderConsent?: boolean;
}

function validateProfile(input: ProfileInput): void {
  const name = input.displayName.trim();
  if (name.length < 1 || name.length > 200) throw validation('invalid_name', 'displayName must be 1-200 characters');
  if (input.email != null && (input.email.length > 320 || !EMAIL.test(input.email))) {
    throw validation('invalid_email', 'email is not valid');
  }
  if (input.phone != null && !PHONE.test(input.phone)) throw validation('invalid_phone', 'phone is not valid');
}

// ---- Interface for other modules (same transaction) -------------------------------------------

/** The customer profile linked to the signed-in portal user, if any. */
export async function findProfileForUser(tx: Tx, workspaceId: string, userId: string): Promise<CustomerProfile | null> {
  const { rows } = await tx.query<ProfileRow>(
    `SELECT ${COLUMNS} FROM app.customer_profiles WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId],
  );
  return rows[0] ? toProfile(rows[0]) : null;
}

export async function getProfileById(tx: Tx, workspaceId: string, id: string): Promise<CustomerProfile | null> {
  const { rows } = await tx.query<ProfileRow>(
    `SELECT ${COLUMNS} FROM app.customer_profiles WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, id],
  );
  return rows[0] ? toProfile(rows[0]) : null;
}

/**
 * Resolve which customer a command acts for.
 * - A customer actor always acts for their own profile; any `requestedCustomerId` must match it.
 * - Staff with `staffPermission` may act for any active customer of the workspace.
 */
export async function resolveCustomerFor(
  tx: Tx,
  actor: WorkspaceActor,
  requestedCustomerId: string | undefined,
  scopes: { own: Parameters<typeof hasModulePermission>[1]; staff: Parameters<typeof hasModulePermission>[1] },
): Promise<{ profile: CustomerProfile; viaStaff: boolean }> {
  if (hasModulePermission(actor, scopes.staff)) {
    if (requestedCustomerId === undefined) throw validation('customer_required', 'customerId is required');
    const profile = await getProfileById(tx, actor.workspaceId, requestedCustomerId);
    if (!profile || profile.status !== 'active') throw notFound('customer');
    return { profile, viaStaff: true };
  }
  if (hasModulePermission(actor, scopes.own)) {
    const profile = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (!profile || profile.status !== 'active') {
      throw conflict('customer_profile_missing', 'create your customer profile first');
    }
    if (requestedCustomerId !== undefined && requestedCustomerId !== profile.id) throw notFound('customer');
    return { profile, viaStaff: false };
  }
  throw forbidden('permission_denied', `role ${actor.role} lacks ${scopes.staff} or ${scopes.own}`);
}

// ---- Commands ----------------------------------------------------------------------------------

/** Staff create a profile (e.g. a walk-in or phone customer without a portal login). */
export async function createCustomer(deps: ModuleDeps, actor: WorkspaceActor, input: ProfileInput, meta: CommandMeta) {
  requirePermission(actor, 'customers.manage');
  validateProfile(input);
  return runCommand(deps, actor, 'customers.create', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const profile = await insertProfile(tx, actor, null, input);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'customer.created',
      targetType: 'customer',
      targetId: profile.id,
      eventType: 'customer.created.v1',
      aggregateVersion: 1,
      payload: { customerId: profile.id, portal: false },
    });
    return { status: 201, body: profile };
  });
}

/**
 * A signed-in customer (role `customer`) creates or returns their own profile. Idempotent per
 * user by the unique (workspace_id, user_id) index.
 */
export async function ensureMyProfile(deps: ModuleDeps, actor: WorkspaceActor, input: ProfileInput, meta: CommandMeta) {
  if (actor.role !== 'customer') throw forbidden('permission_denied', 'only customer accounts have a portal profile');
  validateProfile(input);
  return runCommand(deps, actor, 'customers.ensure_own', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const existing = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (existing) return { status: 200, body: existing };
    const profile = await insertProfile(tx, actor, actor.userId, input);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'customer.created',
      targetType: 'customer',
      targetId: profile.id,
      eventType: 'customer.created.v1',
      aggregateVersion: 1,
      payload: { customerId: profile.id, portal: true },
    });
    return { status: 201, body: profile };
  });
}

async function insertProfile(tx: Tx, actor: WorkspaceActor, userId: string | null, input: ProfileInput) {
  const id = randomUUID();
  const { rows } = await tx.query<ProfileRow>(
    `INSERT INTO app.customer_profiles (tenant_id, workspace_id, id, user_id, display_name, email, phone,
       reminder_consent, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
    [
      actor.tenantId,
      actor.workspaceId,
      id,
      userId,
      input.displayName.trim(),
      input.email ?? null,
      input.phone ?? null,
      input.reminderConsent ?? false,
      actor.userId,
    ],
  );
  return toProfile(rows[0] as ProfileRow);
}

/** Change consent/contact details: staff with customers.manage, or the customer for their own profile. */
export async function updateCustomer(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { customerId: string; expectedVersion: number } & ProfileInput,
  meta: CommandMeta,
) {
  validateProfile(input);
  return runCommand(deps, actor, 'customers.update', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const current = await getProfileById(tx, actor.workspaceId, input.customerId);
    const own = current !== null && current.userId === actor.userId;
    if (!current || (!own && !hasModulePermission(actor, 'customers.manage'))) {
      if (current && hasModulePermission(actor, 'customers.read')) {
        throw forbidden('permission_denied', 'customers.manage required');
      }
      throw notFound('customer');
    }
    const { rows } = await tx.query<ProfileRow>(
      `UPDATE app.customer_profiles SET display_name = $3, email = $4, phone = $5, reminder_consent = $6,
              updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND version = $7 RETURNING ${COLUMNS}`,
      [
        actor.workspaceId,
        input.customerId,
        input.displayName.trim(),
        input.email ?? null,
        input.phone ?? null,
        input.reminderConsent ?? current.reminderConsent,
        input.expectedVersion,
      ],
    );
    const row = rows[0];
    if (!row) throw conflict('version_conflict', 'the customer was changed by someone else; reload and retry');
    const profile = toProfile(row);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'customer.updated',
      targetType: 'customer',
      targetId: profile.id,
      eventType: 'customer.updated.v1',
      aggregateVersion: profile.version,
      payload: { customerId: profile.id, userId: profile.userId, reminderConsent: profile.reminderConsent },
    });
    return { status: 200, body: profile };
  });
}

export interface CustomerNote {
  id: string;
  customerId: string;
  authorId: string;
  visibility: 'internal' | 'private';
  body: string;
  createdAt: string;
}

export async function addCustomerNote(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { customerId: string; visibility: 'internal' | 'private'; body: string },
  meta: CommandMeta,
) {
  requirePermission(actor, 'customers.notes');
  if (!oneOf(input.visibility, ['internal', 'private'])) {
    throw validation('invalid_visibility', 'visibility must be internal or private');
  }
  if (input.body.trim().length < 1 || input.body.length > 4000)
    throw validation('invalid_body', 'note must be 1-4000 characters');
  return runCommand(deps, actor, 'customers.add_note', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    if (!(await getProfileById(tx, actor.workspaceId, input.customerId))) throw notFound('customer');
    const id = randomUUID();
    await tx.query(
      `INSERT INTO app.customer_notes (tenant_id, workspace_id, id, customer_id, author_id, visibility, body)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [actor.tenantId, actor.workspaceId, id, input.customerId, actor.userId, input.visibility, input.body],
    );
    // The note body is personal data: it is never copied into audit metadata or events.
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'customer.note_added',
      targetType: 'customer',
      targetId: input.customerId,
      eventType: 'customer.note_added.v1',
      payload: { customerId: input.customerId, noteId: id, visibility: input.visibility },
    });
    return { status: 201, body: { id } };
  });
}

// ---- Queries -----------------------------------------------------------------------------------

export async function listCustomers(deps: ModuleDeps, actor: WorkspaceActor, limit = 50): Promise<CustomerProfile[]> {
  requirePermission(actor, 'customers.read');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<ProfileRow>(
      `SELECT ${COLUMNS} FROM app.customer_profiles WHERE workspace_id = $1 ORDER BY display_name, id LIMIT $2`,
      [actor.workspaceId, Math.min(Math.max(limit, 1), 200)],
    );
    return rows.map(toProfile);
  });
}

export async function getMyProfile(deps: ModuleDeps, actor: WorkspaceActor): Promise<CustomerProfile | null> {
  return runQuery(deps, actor, (tx) => findProfileForUser(tx, actor.workspaceId, actor.userId));
}

/** Notes are staff-only. RLS additionally hides other authors' private notes. */
export async function listCustomerNotes(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  customerId: string,
): Promise<CustomerNote[]> {
  requirePermission(actor, 'customers.notes');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<{
      id: string;
      customer_id: string;
      author_id: string;
      visibility: 'internal' | 'private';
      body: string;
      created_at: Date;
    }>(
      `SELECT id, customer_id, author_id, visibility, body, created_at FROM app.customer_notes
        WHERE workspace_id = $1 AND customer_id = $2 ORDER BY created_at DESC, id DESC LIMIT 200`,
      [actor.workspaceId, customerId],
    );
    return rows.map((r) => ({
      id: r.id,
      customerId: r.customer_id,
      authorId: r.author_id,
      visibility: r.visibility,
      body: r.body,
      createdAt: r.created_at.toISOString(),
    }));
  });
}
