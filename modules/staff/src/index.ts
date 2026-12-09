import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  notFound,
  parseInstant,
  recordEffect,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';

/**
 * Employees (#31) with the basic team shift roster the Phase 03 directive asks for.
 * Deliberately minimal personal data: a display name, an optional job title and an optional link to
 * the employee's own workspace login. No attendance, time tracking or HR records. Shift rules, swaps
 * and availability belong to Shift Planning (#32), which stays `proposed`.
 */
export const MODULE_ID = 'mod.employees';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Employees',
  kind: 'horizontal',
  dependsOn: [],
  permissions: ['staff.read', 'staff.manage'],
  ownsTables: ['app.employees', 'app.shifts'],
  emits: ['employee.created.v1', 'employee.updated.v1', 'shift.planned.v1', 'shift.changed.v1', 'shift.cancelled.v1'],
  blockedOn: ['F2 module registry/entitlements (EntitlementGate adapter)', 'F1 apps/api routes'],
};

const MAX_SHIFT_MS = 16 * 60 * 60 * 1000;
const MAX_ROSTER_DAYS = 62;
/** Roles that may be linked to an employee record: staff, never customers or service identities. */
const STAFF_ROLES = ['owner', 'manager', 'shift_lead', 'operator'];

export interface Employee {
  id: string;
  userId: string | null;
  displayName: string;
  jobTitle: string | null;
  active: boolean;
  version: number;
}

interface EmployeeRow {
  id: string;
  user_id: string | null;
  display_name: string;
  job_title: string | null;
  active: boolean;
  version: number;
}

const EMPLOYEE_COLUMNS = 'id, user_id, display_name, job_title, active, version';

function toEmployee(r: EmployeeRow): Employee {
  return {
    id: r.id,
    userId: r.user_id,
    displayName: r.display_name,
    jobTitle: r.job_title,
    active: r.active,
    version: r.version,
  };
}

export interface Shift {
  id: string;
  employeeId: string;
  employeeName: string;
  startsAt: string;
  endsAt: string;
  status: 'planned' | 'cancelled';
  publicNote: string | null;
  version: number;
}

interface ShiftRow {
  id: string;
  employee_id: string;
  employee_name: string;
  starts_at: Date;
  ends_at: Date;
  status: 'planned' | 'cancelled';
  public_note: string | null;
  version: number;
}

function toShift(r: ShiftRow): Shift {
  return {
    id: r.id,
    employeeId: r.employee_id,
    employeeName: r.employee_name,
    startsAt: r.starts_at.toISOString(),
    endsAt: r.ends_at.toISOString(),
    status: r.status,
    publicNote: r.public_note,
    version: r.version,
  };
}

const SHIFT_SELECT = `SELECT s.id, s.employee_id, e.display_name AS employee_name, s.starts_at, s.ends_at, s.status,
       s.public_note, s.version
  FROM app.shifts s JOIN app.employees e ON e.workspace_id = s.workspace_id AND e.id = s.employee_id`;

// ---- Interface for other modules (same transaction) -------------------------------------------

export async function getEmployee(tx: Tx, workspaceId: string, id: string): Promise<Employee | null> {
  const { rows } = await tx.query<EmployeeRow>(
    `SELECT ${EMPLOYEE_COLUMNS} FROM app.employees WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, id],
  );
  return rows[0] ? toEmployee(rows[0]) : null;
}

export async function findEmployeeForUser(tx: Tx, workspaceId: string, userId: string): Promise<Employee | null> {
  const { rows } = await tx.query<EmployeeRow>(
    `SELECT ${EMPLOYEE_COLUMNS} FROM app.employees WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId],
  );
  return rows[0] ? toEmployee(rows[0]) : null;
}

/** Planned shifts overlapping [from, to), for the operational overview. */
export async function countPlannedShifts(tx: Tx, workspaceId: string, from: Date, to: Date): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM app.shifts
      WHERE workspace_id = $1 AND status = 'planned' AND starts_at < $3 AND ends_at > $2`,
    [workspaceId, from, to],
  );
  return Number(rows[0]?.n ?? 0);
}

// ---- Validation --------------------------------------------------------------------------------

export interface EmployeeInput {
  displayName: string;
  jobTitle?: string | null;
  userId?: string | null;
}

function validateEmployee(input: EmployeeInput): void {
  const name = input.displayName.trim();
  if (name.length < 1 || name.length > 200) throw validation('invalid_name', 'displayName must be 1-200 characters');
  if (input.jobTitle != null && input.jobTitle.length > 100)
    throw validation('invalid_job_title', 'jobTitle is too long');
}

function parseWindow(startsAt: string, endsAt: string): { start: Date; end: Date } {
  const start = parseInstant(startsAt, 'startsAt');
  const end = parseInstant(endsAt, 'endsAt');
  if (end <= start) throw validation('invalid_window', 'endsAt must be after startsAt');
  if (end.getTime() - start.getTime() > MAX_SHIFT_MS) throw validation('shift_too_long', 'a shift is at most 16 hours');
  return { start, end };
}

function validateNote(note: string | null | undefined): void {
  if (note != null && note.length > 500) throw validation('invalid_note', 'publicNote is at most 500 characters');
}

/** The linked login must be an active staff member of this workspace (not a customer). */
async function assertStaffMember(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const { rows } = await tx.query<{ role_key: string }>(
    `SELECT rb.role_key
       FROM app.memberships m
       JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id AND rb.revoked_at IS NULL
      WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'`,
    [workspaceId, userId],
  );
  const role = rows[0]?.role_key;
  if (role === undefined || !STAFF_ROLES.includes(role)) throw notFound('staff_member');
}

/** Exclusion constraint violations become a domain conflict; the savepoint keeps the transaction usable. */
async function withOverlapGuard<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.query('SAVEPOINT shift_write');
  try {
    const result = await fn();
    await tx.query('RELEASE SAVEPOINT shift_write');
    return result;
  } catch (error) {
    if ((error as { code?: string }).code !== '23P01') throw error;
    await tx.query('ROLLBACK TO SAVEPOINT shift_write');
    throw conflict('shift_overlap', 'the employee already has a planned shift in this time');
  }
}

// ---- Employees ---------------------------------------------------------------------------------

export async function createEmployee(deps: ModuleDeps, actor: WorkspaceActor, input: EmployeeInput, meta: CommandMeta) {
  requirePermission(actor, 'staff.manage');
  validateEmployee(input);
  return runCommand(deps, actor, 'staff.create_employee', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    if (input.userId != null) {
      await assertStaffMember(tx, actor.workspaceId, input.userId);
      if (await findEmployeeForUser(tx, actor.workspaceId, input.userId)) {
        throw conflict('user_already_linked', 'this login is already linked to an employee');
      }
    }
    const id = randomUUID();
    const { rows } = await tx.query<EmployeeRow>(
      `INSERT INTO app.employees (tenant_id, workspace_id, id, user_id, display_name, job_title)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${EMPLOYEE_COLUMNS}`,
      [actor.tenantId, actor.workspaceId, id, input.userId ?? null, input.displayName.trim(), input.jobTitle ?? null],
    );
    const employee = toEmployee(rows[0] as EmployeeRow);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'employee.created',
      targetType: 'employee',
      targetId: id,
      eventType: 'employee.created.v1',
      aggregateVersion: 1,
      payload: { employeeId: id, linkedLogin: employee.userId !== null },
    });
    return { status: 201, body: employee };
  });
}

export interface EmployeeUpdate {
  employeeId: string;
  expectedVersion: number;
  displayName?: string;
  jobTitle?: string | null;
  active?: boolean;
}

/**
 * Change an employee. Deactivation is refused while the employee still has planned future shifts,
 * so the roster never silently loses cover; cancel or reassign them first.
 */
export async function updateEmployee(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: EmployeeUpdate,
  meta: CommandMeta,
) {
  requirePermission(actor, 'staff.manage');
  validateEmployee({ displayName: input.displayName ?? 'unchanged', jobTitle: input.jobTitle ?? null });
  return runCommand(deps, actor, 'staff.update_employee', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const current = await getEmployee(tx, actor.workspaceId, input.employeeId);
    if (!current) throw notFound('employee');
    if (input.active === false && current.active) {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM app.shifts
          WHERE workspace_id = $1 AND employee_id = $2 AND status = 'planned' AND ends_at > now()`,
        [actor.workspaceId, input.employeeId],
      );
      if (Number(rows[0]?.n ?? 0) > 0) {
        throw conflict('employee_has_shifts', 'cancel or reassign the planned shifts before deactivating');
      }
    }
    const { rows } = await tx.query<EmployeeRow>(
      `UPDATE app.employees SET display_name = $4, job_title = $5, active = $6, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 AND version = $3 RETURNING ${EMPLOYEE_COLUMNS}`,
      [
        actor.workspaceId,
        input.employeeId,
        input.expectedVersion,
        input.displayName?.trim() ?? current.displayName,
        input.jobTitle === undefined ? current.jobTitle : input.jobTitle,
        input.active ?? current.active,
      ],
    );
    const employee = rows[0] ? toEmployee(rows[0]) : null;
    if (!employee) throw conflict('version_conflict', 'the employee was changed by someone else; reload and retry');
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'employee.updated',
      targetType: 'employee',
      targetId: employee.id,
      eventType: 'employee.updated.v1',
      aggregateVersion: employee.version,
      payload: { employeeId: employee.id, active: employee.active },
    });
    return { status: 200, body: employee };
  });
}

export async function listEmployees(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  includeInactive = false,
): Promise<Employee[]> {
  requirePermission(actor, 'staff.read');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<EmployeeRow>(
      `SELECT ${EMPLOYEE_COLUMNS} FROM app.employees
        WHERE workspace_id = $1 AND ($2 OR active) ORDER BY display_name, id LIMIT 500`,
      [actor.workspaceId, includeInactive],
    );
    return rows.map(toEmployee);
  });
}

// ---- Shifts ------------------------------------------------------------------------------------

export interface PlanShiftInput {
  employeeId: string;
  startsAt: string;
  endsAt: string;
  publicNote?: string | null;
}

/** Plan a shift. The database exclusion constraint makes overlapping shifts impossible, also under races. */
export async function planShift(deps: ModuleDeps, actor: WorkspaceActor, input: PlanShiftInput, meta: CommandMeta) {
  requirePermission(actor, 'staff.manage');
  const { start, end } = parseWindow(input.startsAt, input.endsAt);
  validateNote(input.publicNote);
  return runCommand(deps, actor, 'staff.plan_shift', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const employee = await getEmployee(tx, actor.workspaceId, input.employeeId);
    if (!employee) throw notFound('employee');
    if (!employee.active) throw conflict('employee_inactive', 'the employee is not active');
    const id = randomUUID();
    await withOverlapGuard(tx, () =>
      tx.query(
        `INSERT INTO app.shifts (tenant_id, workspace_id, id, employee_id, starts_at, ends_at, public_note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [actor.tenantId, actor.workspaceId, id, employee.id, start, end, input.publicNote ?? null, actor.userId],
      ),
    );
    const shift = await readShift(tx, actor.workspaceId, id);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'shift.planned',
      targetType: 'shift',
      targetId: id,
      eventType: 'shift.planned.v1',
      aggregateVersion: 1,
      payload: { shiftId: id, employeeId: employee.id, startsAt: shift.startsAt, endsAt: shift.endsAt },
    });
    return { status: 201, body: shift };
  });
}

export interface ChangeShiftInput {
  shiftId: string;
  expectedVersion: number;
  /** Move the shift; omit both to keep the time. */
  startsAt?: string;
  endsAt?: string;
  cancel?: boolean;
  publicNote?: string | null;
}

export async function changeShift(deps: ModuleDeps, actor: WorkspaceActor, input: ChangeShiftInput, meta: CommandMeta) {
  requirePermission(actor, 'staff.manage');
  if ((input.startsAt === undefined) !== (input.endsAt === undefined)) {
    throw validation('invalid_window', 'give both startsAt and endsAt to move a shift');
  }
  const window =
    input.startsAt !== undefined && input.endsAt !== undefined ? parseWindow(input.startsAt, input.endsAt) : null;
  if (window && input.cancel === true) throw validation('invalid_change', 'move or cancel, not both');
  validateNote(input.publicNote);
  return runCommand(deps, actor, 'staff.change_shift', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const current = await readShiftOrNull(tx, actor.workspaceId, input.shiftId);
    if (!current) throw notFound('shift');
    if (current.status === 'cancelled') throw conflict('shift_cancelled', 'the shift is already cancelled');
    if (current.version !== input.expectedVersion) {
      throw conflict('version_conflict', 'the shift was changed by someone else; reload and retry');
    }
    const updated = await withOverlapGuard(tx, async () => {
      const { rowCount } = await tx.query(
        `UPDATE app.shifts SET starts_at = $4, ends_at = $5, status = $6, public_note = $7,
                updated_at = now(), version = version + 1
          WHERE workspace_id = $1 AND id = $2 AND version = $3`,
        [
          actor.workspaceId,
          input.shiftId,
          input.expectedVersion,
          window?.start ?? new Date(current.startsAt),
          window?.end ?? new Date(current.endsAt),
          input.cancel === true ? 'cancelled' : 'planned',
          input.publicNote === undefined ? current.publicNote : input.publicNote,
        ],
      );
      return rowCount === 1;
    });
    if (!updated) throw conflict('version_conflict', 'the shift was changed by someone else; reload and retry');
    const shift = await readShift(tx, actor.workspaceId, input.shiftId);
    const cancelled = shift.status === 'cancelled';
    await recordEffect(tx, actor, meta.correlationId, {
      action: cancelled ? 'shift.cancelled' : 'shift.changed',
      targetType: 'shift',
      targetId: shift.id,
      eventType: cancelled ? 'shift.cancelled.v1' : 'shift.changed.v1',
      aggregateVersion: shift.version,
      payload: { shiftId: shift.id, employeeId: shift.employeeId, startsAt: shift.startsAt, endsAt: shift.endsAt },
    });
    return { status: 200, body: shift };
  });
}

async function readShiftOrNull(tx: Tx, workspaceId: string, id: string): Promise<Shift | null> {
  const { rows } = await tx.query<ShiftRow>(`${SHIFT_SELECT} WHERE s.workspace_id = $1 AND s.id = $2`, [
    workspaceId,
    id,
  ]);
  return rows[0] ? toShift(rows[0]) : null;
}

async function readShift(tx: Tx, workspaceId: string, id: string): Promise<Shift> {
  const shift = await readShiftOrNull(tx, workspaceId, id);
  if (!shift) throw notFound('shift');
  return shift;
}

function parseRange(from: string, to: string): { start: Date; end: Date } {
  const start = parseInstant(from, 'from');
  const end = parseInstant(to, 'to');
  if (end <= start) {
    throw validation('invalid_range', 'from and to must be ISO-8601 instants with from < to');
  }
  if (end.getTime() - start.getTime() > MAX_ROSTER_DAYS * 86_400_000) {
    throw validation('range_too_long', `the roster range is at most ${String(MAX_ROSTER_DAYS)} days`);
  }
  return { start, end };
}

/** The team roster for [from, to): planned shifts of every employee (visible to the whole team). */
export async function listRoster(deps: ModuleDeps, actor: WorkspaceActor, from: string, to: string): Promise<Shift[]> {
  requirePermission(actor, 'staff.read');
  const { start, end } = parseRange(from, to);
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<ShiftRow>(
      `${SHIFT_SELECT} WHERE s.workspace_id = $1 AND s.status = 'planned' AND s.starts_at < $3 AND s.ends_at > $2
        ORDER BY s.starts_at, s.id LIMIT 1000`,
      [actor.workspaceId, start, end],
    );
    return rows.map(toShift);
  });
}

/** The signed-in staff member's own planned shifts. Empty when the login is not linked to an employee. */
export async function listMyShifts(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  from: string,
  to: string,
): Promise<Shift[]> {
  requirePermission(actor, 'staff.read');
  const { start, end } = parseRange(from, to);
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<ShiftRow>(
      `${SHIFT_SELECT} WHERE s.workspace_id = $1 AND e.user_id = $2 AND s.status = 'planned'
          AND s.starts_at < $4 AND s.ends_at > $3
        ORDER BY s.starts_at, s.id LIMIT 500`,
      [actor.workspaceId, actor.userId, start, end],
    );
    return rows.map(toShift);
  });
}
