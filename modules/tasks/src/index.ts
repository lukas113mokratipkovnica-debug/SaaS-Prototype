import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  forbidden,
  hasModulePermission,
  notFound,
  notify,
  oneOf,
  parseInstant,
  recordEffect,
  requireAnyPermission,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';
import { findEmployeeForUser, getEmployee } from '@saas/mod-staff';
import type { TaskAction, TaskParty, TaskStatus } from './state.js';
import { decideTaskTransition, isTaskAction } from './state.js';

export * from './state.js';

/** Task Management (#33): operational to-dos for the team, optionally linked to a business object. */
export const MODULE_ID = 'mod.task-management';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Task Management',
  kind: 'horizontal',
  dependsOn: ['mod.employees'],
  permissions: ['tasks.read', 'tasks.manage', 'tasks.work'],
  ownsTables: ['app.tasks'],
  emits: ['task.created.v1', 'task.assigned.v1', 'task.status_changed.v1'],
  blockedOn: ['F2 module registry/entitlements (EntitlementGate adapter)', 'F1 apps/api routes'],
};

const PRIORITIES = ['low', 'normal', 'high'] as const;
const SUBJECT_TYPES = ['order', 'booking', 'customer', 'stock_item', 'conversation'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TaskPriority = (typeof PRIORITIES)[number];
export type TaskSubjectType = (typeof SUBJECT_TYPES)[number];

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeEmployeeId: string | null;
  dueAt: string | null;
  subject: { type: TaskSubjectType; id: string } | null;
  version: number;
}

interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_employee_id: string | null;
  due_at: Date | null;
  subject_type: TaskSubjectType | null;
  subject_id: string | null;
  version: number;
}

const COLUMNS =
  'id, title, description, status, priority, assignee_employee_id, due_at, subject_type, subject_id, version';

function toTask(r: TaskRow): Task {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    status: r.status,
    priority: r.priority,
    assigneeEmployeeId: r.assignee_employee_id,
    dueAt: r.due_at ? r.due_at.toISOString() : null,
    subject: r.subject_type && r.subject_id ? { type: r.subject_type, id: r.subject_id } : null,
    version: r.version,
  };
}

async function readTask(tx: Tx, workspaceId: string, id: string, lock = false): Promise<Task | null> {
  const { rows } = await tx.query<TaskRow>(
    `SELECT ${COLUMNS} FROM app.tasks WHERE workspace_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
    [workspaceId, id],
  );
  return rows[0] ? toTask(rows[0]) : null;
}

/** Open and overdue counts, for the operational overview. */
export async function taskCounts(tx: Tx, workspaceId: string, now: Date): Promise<{ open: number; overdue: number }> {
  const { rows } = await tx.query<{ open: string; overdue: string }>(
    `SELECT count(*) AS open, count(*) FILTER (WHERE due_at < $2) AS overdue
       FROM app.tasks WHERE workspace_id = $1 AND status IN ('open', 'in_progress')`,
    [workspaceId, now],
  );
  return { open: Number(rows[0]?.open ?? 0), overdue: Number(rows[0]?.overdue ?? 0) };
}

// ---- Validation --------------------------------------------------------------------------------

export interface NewTask {
  title: string;
  description?: string | null;
  priority?: TaskPriority;
  assigneeEmployeeId?: string | null;
  dueAt?: string | null;
  subject?: { type: TaskSubjectType; id: string } | null;
}

function parseDue(dueAt: string | null | undefined): Date | null {
  if (dueAt == null) return null;
  return parseInstant(dueAt, 'dueAt');
}

function validateTask(input: NewTask): void {
  const title = input.title.trim();
  if (title.length < 1 || title.length > 200) throw validation('invalid_title', 'title must be 1-200 characters');
  if (input.description != null && input.description.length > 4000) {
    throw validation('invalid_description', 'description is at most 4000 characters');
  }
  if (input.priority !== undefined && !oneOf(input.priority, PRIORITIES)) {
    throw validation('invalid_priority', 'priority must be low, normal or high');
  }
  if (input.subject != null && (!oneOf(input.subject.type, SUBJECT_TYPES) || !UUID.test(input.subject.id))) {
    throw validation('invalid_subject', 'subject needs a known type and a UUID');
  }
}

async function requireActiveEmployee(tx: Tx, workspaceId: string, employeeId: string) {
  const employee = await getEmployee(tx, workspaceId, employeeId);
  if (!employee) throw notFound('employee');
  if (!employee.active) throw conflict('employee_inactive', 'the employee is not active');
  return employee;
}

async function notifyAssignee(tx: Tx, actor: WorkspaceActor, task: Task, assigneeUserId: string | null) {
  if (assigneeUserId === null || assigneeUserId === actor.userId) return;
  await notify(tx, {
    tenantId: actor.tenantId,
    workspaceId: actor.workspaceId,
    recipientUserId: assigneeUserId,
    kind: 'task.assigned',
    sourceKey: `task:${task.id}:assigned:${String(task.version)}`,
    payload: { taskId: task.id, title: task.title, dueAt: task.dueAt },
  });
}

// ---- Commands ----------------------------------------------------------------------------------

/**
 * Create a task. Managers may assign anyone; a team member without tasks.manage may only create a
 * task for themselves (assigned to their own employee record), e.g. "recount shelf 3".
 */
export async function createTask(deps: ModuleDeps, actor: WorkspaceActor, input: NewTask, meta: CommandMeta) {
  const scope = requireAnyPermission(actor, ['tasks.manage', 'tasks.work']);
  validateTask(input);
  const due = parseDue(input.dueAt);
  return runCommand(deps, actor, 'tasks.create', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    let assigneeId = input.assigneeEmployeeId ?? null;
    let assigneeUserId: string | null = null;
    if (scope === 'tasks.work') {
      const me = await findEmployeeForUser(tx, actor.workspaceId, actor.userId);
      if (!me?.active) throw forbidden('not_an_employee', 'your login is not linked to an active employee');
      if (assigneeId !== null && assigneeId !== me.id) {
        throw forbidden('permission_denied', 'only managers assign tasks to others');
      }
      assigneeId = me.id;
    } else if (assigneeId !== null) {
      assigneeUserId = (await requireActiveEmployee(tx, actor.workspaceId, assigneeId)).userId;
    }
    const id = randomUUID();
    const { rows } = await tx.query<TaskRow>(
      `INSERT INTO app.tasks (tenant_id, workspace_id, id, title, description, status, priority,
         assignee_employee_id, due_at, subject_type, subject_id, created_by)
       VALUES ($1, $2, $3, $4, $5, 'open', $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
      [
        actor.tenantId,
        actor.workspaceId,
        id,
        input.title.trim(),
        input.description ?? null,
        input.priority ?? 'normal',
        assigneeId,
        due,
        input.subject?.type ?? null,
        input.subject?.id ?? null,
        actor.userId,
      ],
    );
    const task = toTask(rows[0] as TaskRow);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'task.created',
      targetType: 'task',
      targetId: id,
      eventType: 'task.created.v1',
      aggregateVersion: 1,
      payload: { taskId: id, assigneeEmployeeId: task.assigneeEmployeeId, priority: task.priority },
    });
    await notifyAssignee(tx, actor, task, assigneeUserId);
    return { status: 201, body: task };
  });
}

export interface AssignTaskInput {
  taskId: string;
  expectedVersion: number;
  /** null unassigns. */
  assigneeEmployeeId: string | null;
}

export async function assignTask(deps: ModuleDeps, actor: WorkspaceActor, input: AssignTaskInput, meta: CommandMeta) {
  requirePermission(actor, 'tasks.manage');
  return runCommand(deps, actor, 'tasks.assign', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const current = await readTask(tx, actor.workspaceId, input.taskId, true);
    if (!current) throw notFound('task');
    if (current.status === 'done' || current.status === 'cancelled') {
      throw conflict('task_closed', 'reopen the task before reassigning it');
    }
    if (current.version !== input.expectedVersion) {
      throw conflict('version_conflict', 'the task was changed by someone else; reload and retry');
    }
    const assignee =
      input.assigneeEmployeeId === null
        ? null
        : await requireActiveEmployee(tx, actor.workspaceId, input.assigneeEmployeeId);
    const { rows } = await tx.query<TaskRow>(
      `UPDATE app.tasks SET assignee_employee_id = $3, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [actor.workspaceId, current.id, assignee?.id ?? null],
    );
    const task = toTask(rows[0] as TaskRow);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'task.assigned',
      targetType: 'task',
      targetId: task.id,
      eventType: 'task.assigned.v1',
      aggregateVersion: task.version,
      payload: { taskId: task.id, assigneeEmployeeId: task.assigneeEmployeeId },
    });
    await notifyAssignee(tx, actor, task, assignee?.userId ?? null);
    return { status: 200, body: task };
  });
}

export interface TransitionTaskInput {
  taskId: string;
  expectedVersion: number;
  action: TaskAction;
}

export async function transitionTask(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: TransitionTaskInput,
  meta: CommandMeta,
) {
  requireAnyPermission(actor, ['tasks.manage', 'tasks.work']);
  if (!isTaskAction(input.action)) throw validation('invalid_action', 'unknown task action');
  return runCommand(deps, actor, 'tasks.transition', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const current = await readTask(tx, actor.workspaceId, input.taskId, true);
    if (!current) throw notFound('task');
    let party: TaskParty;
    if (hasModulePermission(actor, 'tasks.manage')) {
      party = 'manager';
    } else {
      const me = await findEmployeeForUser(tx, actor.workspaceId, actor.userId);
      if (!me || current.assigneeEmployeeId !== me.id) {
        throw forbidden('not_assignee', 'only the assignee or a manager can change this task');
      }
      party = 'assignee';
    }
    if (current.version !== input.expectedVersion) {
      throw conflict('version_conflict', 'the task was changed by someone else; reload and retry');
    }
    const decision = decideTaskTransition(current.status, input.action, party);
    if (!decision.ok) {
      if (decision.reason === 'not_allowed_for_party')
        throw forbidden('permission_denied', `${party} cannot ${input.action}`);
      throw conflict('invalid_transition', `cannot ${input.action} a task that is ${current.status}`, {
        status: current.status,
      });
    }
    const { rows } = await tx.query<TaskRow>(
      `UPDATE app.tasks SET status = $3, updated_at = now(), version = version + 1
        WHERE workspace_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [actor.workspaceId, current.id, decision.to],
    );
    const task = toTask(rows[0] as TaskRow);
    await recordEffect(tx, actor, meta.correlationId, {
      action: `task.${input.action}`,
      targetType: 'task',
      targetId: task.id,
      eventType: 'task.status_changed.v1',
      aggregateVersion: task.version,
      payload: { taskId: task.id, from: current.status, to: task.status },
    });
    return { status: 200, body: task };
  });
}

// ---- Queries -----------------------------------------------------------------------------------

export interface TaskFilter {
  status?: TaskStatus;
  assigneeEmployeeId?: string;
  limit?: number;
}

export async function listTasks(deps: ModuleDeps, actor: WorkspaceActor, filter: TaskFilter = {}): Promise<Task[]> {
  requirePermission(actor, 'tasks.read');
  if (filter.status !== undefined && !oneOf(filter.status, ['open', 'in_progress', 'done', 'cancelled'])) {
    throw validation('invalid_status', 'unknown task status');
  }
  if (filter.assigneeEmployeeId !== undefined && !UUID.test(filter.assigneeEmployeeId)) {
    throw validation('invalid_assignee', 'assigneeEmployeeId must be a UUID');
  }
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 200);
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<TaskRow>(
      `SELECT ${COLUMNS} FROM app.tasks
        WHERE workspace_id = $1 AND ($2::text IS NULL OR status = $2) AND ($3::uuid IS NULL OR assignee_employee_id = $3)
        ORDER BY due_at NULLS LAST, created_at, id LIMIT $4`,
      [actor.workspaceId, filter.status ?? null, filter.assigneeEmployeeId ?? null, limit],
    );
    return rows.map(toTask);
  });
}

/** Open and in-progress tasks assigned to the signed-in staff member. */
export async function listMyTasks(deps: ModuleDeps, actor: WorkspaceActor): Promise<Task[]> {
  requireAnyPermission(actor, ['tasks.work', 'tasks.manage']);
  return runQuery(deps, actor, async (tx) => {
    const me = await findEmployeeForUser(tx, actor.workspaceId, actor.userId);
    if (!me) return [];
    const { rows } = await tx.query<TaskRow>(
      `SELECT ${COLUMNS} FROM app.tasks
        WHERE workspace_id = $1 AND assignee_employee_id = $2 AND status IN ('open', 'in_progress')
        ORDER BY due_at NULLS LAST, created_at, id LIMIT 200`,
      [actor.workspaceId, me.id],
    );
    return rows.map(toTask);
  });
}
