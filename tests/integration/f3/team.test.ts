// Employees and shifts (#31), Task Management (#33), Web Chat intake (#01) and the operational
// overview: business rules, RBAC, entitlements, concurrency and tenant isolation, against real
// PostgreSQL as the runtime role. SYNTHETIC TEST DATA ONLY.
import type { WorkspaceActor } from '@saas/authorization';
import { withContext } from '@saas/db';
import type { ModuleDeps } from '@saas/module-kernel';
import { configureOperations, DomainError, listMyNotifications } from '@saas/module-kernel';
import { ensureMyProfile } from '@saas/mod-customer-profiles';
import { getOperationalOverview } from '@saas/mod-overview';
import { changeShift, createEmployee, listMyShifts, listRoster, planShift, updateEmployee } from '@saas/mod-staff';
import { assignTask, createTask, listMyTasks, listTasks, transitionTask } from '@saas/mod-tasks';
import {
  CHAT_LIMITS,
  closeConversation,
  getThread,
  listInbox,
  listMyConversations,
  postMessage,
  startConversation,
  takeOverConversation,
} from '@saas/mod-webchat';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import { DEFAULT_SETTINGS, depsFor, meta, readAs, resolveActor, runtimePool, seedOrg, workerPool } from './fixtures.js';

const TEAM_MODULES = ['mod.employees', 'mod.task-management', 'mod.web-chat', 'mod.customer-profiles'];
const TEAM_TABLES = ['employees', 'shifts', 'tasks', 'conversations', 'conversation_messages'];

interface Team {
  org: Org;
  owner: WorkspaceActor;
  lead: WorkspaceActor;
  op1: WorkspaceActor;
  op2: WorkspaceActor;
  customer: WorkspaceActor;
  customer2: WorkspaceActor;
  customer3: WorkspaceActor;
}

let deps: ModuleDeps;
let a: Team;
let b: Team;

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

async function build(label: string): Promise<Team> {
  const org = await seedOrg(label, {
    owner: 'owner',
    lead: 'shift_lead',
    op1: 'operator',
    op2: 'operator',
    customer: 'customer',
    customer2: 'customer',
    customer3: 'customer',
  });
  const t: Team = {
    org,
    owner: await resolveActor(org, 'owner'),
    lead: await resolveActor(org, 'lead'),
    op1: await resolveActor(org, 'op1'),
    op2: await resolveActor(org, 'op2'),
    customer: await resolveActor(org, 'customer'),
    customer2: await resolveActor(org, 'customer2'),
    customer3: await resolveActor(org, 'customer3'),
  };
  return t;
}

/** Whole hours from a fixed point far in the future, so shifts never collide with "now" rules. */
function at(dayOffset: number, hour: number): string {
  return new Date(Date.UTC(2031, 0, 6 + dayOffset, hour, 0, 0)).toISOString();
}

beforeAll(async () => {
  a = await build('team-a');
  b = await build('team-b');
  deps = depsFor({ [a.org.workspaceId]: TEAM_MODULES, [b.org.workspaceId]: TEAM_MODULES });
  for (const t of [a, b]) await configureOperations(deps, t.owner, DEFAULT_SETTINGS, meta('settings'));
});

afterAll(async () => {
  await runtimePool.end();
  await workerPool.end();
});

describe('employees and shifts (#31)', () => {
  let emp1 = '';
  let emp2 = '';

  it('links an employee only to a staff login of the same workspace, once', async () => {
    const e1 = await createEmployee(
      deps,
      a.owner,
      { displayName: 'Ana Test', jobTitle: 'Front desk', userId: a.op1.userId },
      meta('emp'),
    );
    expect(e1.status).toBe(201);
    emp1 = e1.body.id;
    emp2 = (await createEmployee(deps, a.owner, { displayName: 'Bruno Test', userId: a.op2.userId }, meta('emp'))).body
      .id;
    await expectDomainError(
      createEmployee(deps, a.owner, { displayName: 'Dup', userId: a.op1.userId }, meta('emp')),
      'user_already_linked',
    );
    // A customer login is not staff; another workspace's user is not a member here at all.
    await expectDomainError(
      createEmployee(deps, a.owner, { displayName: 'Cust', userId: a.customer.userId }, meta('emp')),
      'staff_member_not_found',
    );
    await expectDomainError(
      createEmployee(deps, a.owner, { displayName: 'Foreign', userId: b.op1.userId }, meta('emp')),
      'staff_member_not_found',
    );
  });

  it('enforces staff scopes: operators read the roster, only managers plan it, customers see nothing', async () => {
    await expectDomainError(createEmployee(deps, a.op1, { displayName: 'X' }, meta('emp')), 'permission_denied');
    await expectDomainError(
      planShift(deps, a.lead, { employeeId: emp1, startsAt: at(0, 8), endsAt: at(0, 16) }, meta('sh')),
      'permission_denied',
    );
    await expectDomainError(listRoster(deps, a.customer, at(0, 0), at(7, 0)), 'permission_denied');
    expect(await listRoster(deps, a.op1, at(0, 0), at(7, 0))).toEqual([]);
  });

  it('prevents overlapping shifts at the constraint level, also for concurrent requests', async () => {
    const first = await planShift(
      deps,
      a.owner,
      { employeeId: emp1, startsAt: at(0, 8), endsAt: at(0, 16), publicNote: 'Front desk' },
      meta('sh'),
    );
    expect(first.status).toBe(201);
    await expectDomainError(
      planShift(deps, a.owner, { employeeId: emp1, startsAt: at(0, 15), endsAt: at(0, 20) }, meta('sh')),
      'shift_overlap',
    );
    // Back-to-back is allowed ([start, end) ranges); another employee may overlap.
    expect(
      (await planShift(deps, a.owner, { employeeId: emp1, startsAt: at(0, 16), endsAt: at(0, 20) }, meta('sh'))).status,
    ).toBe(201);
    expect(
      (await planShift(deps, a.owner, { employeeId: emp2, startsAt: at(0, 8), endsAt: at(0, 16) }, meta('sh'))).status,
    ).toBe(201);

    const racers = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        planShift(deps, a.owner, { employeeId: emp1, startsAt: at(1, 9), endsAt: at(1, 17) }, meta('race')),
      ),
    );
    const ok = racers.filter((r) => r.status === 'fulfilled');
    const rejected = racers.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    for (const r of rejected) expect((r.reason as DomainError).code).toBe('shift_overlap');
    const rows = await readAs<{ n: string }>(
      a.org,
      `SELECT count(*) AS n FROM app.shifts WHERE workspace_id = $1 AND employee_id = $2 AND status = 'planned'
          AND starts_at < $4 AND ends_at > $3`,
      [a.org.workspaceId, emp1, at(1, 0), at(2, 0)],
    );
    expect(rows[0]?.n).toBe('1');
  });

  it('validates shift length, moves with optimistic concurrency and frees the slot on cancel', async () => {
    await expectDomainError(
      planShift(deps, a.owner, { employeeId: emp2, startsAt: at(2, 0), endsAt: at(2, 17) }, meta('sh')),
      'shift_too_long',
    );
    const shift = (
      await planShift(deps, a.owner, { employeeId: emp2, startsAt: at(3, 8), endsAt: at(3, 12) }, meta('sh'))
    ).body;
    const moved = await changeShift(
      deps,
      a.owner,
      { shiftId: shift.id, expectedVersion: shift.version, startsAt: at(3, 10), endsAt: at(3, 14) },
      meta('mv'),
    );
    expect(moved.body).toMatchObject({ startsAt: at(3, 10), endsAt: at(3, 14), version: shift.version + 1 });
    await expectDomainError(
      changeShift(deps, a.owner, { shiftId: shift.id, expectedVersion: shift.version, cancel: true }, meta('mv')),
      'version_conflict',
    );
    await changeShift(
      deps,
      a.owner,
      { shiftId: shift.id, expectedVersion: moved.body.version, cancel: true },
      meta('mv'),
    );
    expect(
      (await planShift(deps, a.owner, { employeeId: emp2, startsAt: at(3, 10), endsAt: at(3, 14) }, meta('sh'))).status,
    ).toBe(201);
  });

  it('shows each employee their own shifts and refuses to deactivate someone with planned shifts', async () => {
    const mine = await listMyShifts(deps, a.op1, at(0, 0), at(7, 0));
    expect(mine.length).toBeGreaterThanOrEqual(3);
    for (const s of mine) expect(s.employeeId).toBe(emp1);
    const roster = await listRoster(deps, a.op2, at(0, 0), at(7, 0));
    expect(new Set(roster.map((s) => s.employeeId))).toEqual(new Set([emp1, emp2]));
    await expectDomainError(
      updateEmployee(deps, a.owner, { employeeId: emp1, expectedVersion: 1, active: false }, meta('emp')),
      'employee_has_shifts',
    );
  });
});

describe('task management (#33)', () => {
  let emp1 = '';
  let emp2 = '';

  beforeAll(async () => {
    const roster = await listRoster(deps, a.owner, at(0, 0), at(7, 0));
    emp1 = roster.find((s) => s.employeeName === 'Ana Test')?.employeeId ?? '';
    emp2 = roster.find((s) => s.employeeName === 'Bruno Test')?.employeeId ?? '';
    expect(emp1).not.toBe('');
  });

  it('assigns a task, notifies the assignee once, and replays a retried create', async () => {
    const m = meta('task');
    const created = await createTask(
      deps,
      a.lead,
      { title: 'Recount shelf 3', priority: 'high', assigneeEmployeeId: emp1, dueAt: '2020-01-01T10:00:00Z' },
      m,
    );
    expect(created.status).toBe(201);
    const again = await createTask(
      deps,
      a.lead,
      { title: 'Recount shelf 3', priority: 'high', assigneeEmployeeId: emp1, dueAt: '2020-01-01T10:00:00Z' },
      m,
    );
    expect(again).toMatchObject({ replayed: true, body: { id: created.body.id } });
    const notes = await listMyNotifications(deps, a.op1);
    expect(notes.filter((n) => n.kind === 'task.assigned' && n.payload.taskId === created.body.id)).toHaveLength(1);
    expect((await listMyTasks(deps, a.op1)).map((t) => t.id)).toContain(created.body.id);
  });

  it('lets only the assignee or a manager work a task; cancel is for managers', async () => {
    const task = (await createTask(deps, a.lead, { title: 'Clean the fridge', assigneeEmployeeId: emp1 }, meta('t')))
      .body;
    await expectDomainError(
      transitionTask(deps, a.op2, { taskId: task.id, expectedVersion: task.version, action: 'start' }, meta('t')),
      'not_assignee',
    );
    const started = await transitionTask(
      deps,
      a.op1,
      { taskId: task.id, expectedVersion: task.version, action: 'start' },
      meta('t'),
    );
    expect(started.body.status).toBe('in_progress');
    await expectDomainError(
      transitionTask(deps, a.op1, { taskId: task.id, expectedVersion: task.version, action: 'finish' }, meta('t')),
      'version_conflict',
    );
    await expectDomainError(
      transitionTask(
        deps,
        a.op1,
        { taskId: task.id, expectedVersion: started.body.version, action: 'cancel' },
        meta('t'),
      ),
      'permission_denied',
    );
    const done = await transitionTask(
      deps,
      a.op1,
      { taskId: task.id, expectedVersion: started.body.version, action: 'finish' },
      meta('t'),
    );
    expect(done.body.status).toBe('done');
    await expectDomainError(
      transitionTask(
        deps,
        a.lead,
        { taskId: task.id, expectedVersion: done.body.version, action: 'cancel' },
        meta('t'),
      ),
      'invalid_transition',
    );
    await expectDomainError(
      transitionTask(
        deps,
        a.op1,
        { taskId: task.id, expectedVersion: done.body.version, action: '__proto__' as 'start' },
        meta('t'),
      ),
      'invalid_action',
    );
    const audit = await readAs<{ action: string }>(
      a.org,
      `SELECT action FROM app.audit_events WHERE target_id = $1 ORDER BY occurred_at, id`,
      [task.id],
    );
    expect(audit.map((r) => r.action)).toEqual(['task.created', 'task.start', 'task.finish']);
  });

  it('lets a team member create tasks only for themselves; customers have no task access', async () => {
    const own = await createTask(deps, a.op2, { title: 'Order new labels' }, meta('t'));
    expect(own.body.assigneeEmployeeId).toBe(emp2);
    await expectDomainError(
      createTask(deps, a.op2, { title: 'For Ana', assigneeEmployeeId: emp1 }, meta('t')),
      'permission_denied',
    );
    await expectDomainError(createTask(deps, a.customer, { title: 'Hi' }, meta('t')), 'permission_denied');
    await expectDomainError(listTasks(deps, a.customer), 'permission_denied');
    await expectDomainError(
      assignTask(deps, a.op1, { taskId: own.body.id, expectedVersion: 1, assigneeEmployeeId: emp1 }, meta('t')),
      'permission_denied',
    );
  });

  it('refuses assignment to an inactive employee', async () => {
    const idle = (await createEmployee(deps, a.owner, { displayName: 'Idle Test' }, meta('emp'))).body;
    await updateEmployee(
      deps,
      a.owner,
      { employeeId: idle.id, expectedVersion: idle.version, active: false },
      meta('e'),
    );
    await expectDomainError(
      createTask(deps, a.lead, { title: 'Nope', assigneeEmployeeId: idle.id }, meta('t')),
      'employee_inactive',
    );
  });
});

describe('web chat intake and handoff (#01)', () => {
  it('requires a customer profile, then queues the question for staff', async () => {
    await expectDomainError(
      startConversation(deps, a.customer, { topic: 'general', body: 'Hello' }, meta('c')),
      'customer_profile_missing',
    );
    for (const c of [a.customer, a.customer2, a.customer3]) {
      await ensureMyProfile(deps, c, { displayName: `Customer ${c.userId.slice(0, 4)}` }, meta('p'));
    }
    await expectDomainError(
      startConversation(deps, a.customer, { topic: 'general', subjectId: a.org.workspaceId, body: 'x' }, meta('c')),
      'invalid_subject',
    );
    await expectDomainError(
      startConversation(deps, a.op1, { topic: 'general', body: 'staff cannot start' }, meta('c')),
      'permission_denied',
    );
  });

  it('hands a conversation from the queue to one staff member, with deliberate takeover', async () => {
    const conv = (
      await startConversation(
        deps,
        a.customer,
        { topic: 'order', subjectId: '00000000-0000-4000-8000-000000000001', body: 'Where is my order? MARKER-CHAT' },
        meta('c'),
      )
    ).body;
    expect(conv.status).toBe('waiting_for_staff');
    expect((await listInbox(deps, a.op1)).map((c) => c.id)).toContain(conv.id);

    const answered = await postMessage(deps, a.op1, { conversationId: conv.id, body: 'It ships today.' }, meta('m'));
    expect(answered.body).toMatchObject({ status: 'assigned', assignedUserId: a.op1.userId });
    expect((await listMyNotifications(deps, a.customer)).some((n) => n.kind === 'chat.staff_replied')).toBe(true);

    // The customer never sees which staff login owns the conversation.
    const seen = await getThread(deps, a.customer, conv.id);
    expect(seen.conversation.assignedUserId).toBeNull();
    expect(seen.messages.map((m) => [m.authorType, m.mine])).toEqual([
      ['customer', true],
      ['staff', false],
    ]);
    expect((await listMyConversations(deps, a.customer))[0]?.assignedUserId).toBeNull();

    await postMessage(deps, a.customer, { conversationId: conv.id, body: 'Thanks!' }, meta('m'));
    expect((await listMyNotifications(deps, a.op1)).some((n) => n.kind === 'chat.customer_wrote')).toBe(true);

    await expectDomainError(
      postMessage(deps, a.op2, { conversationId: conv.id, body: 'I can help' }, meta('m')),
      'assigned_to_other',
    );
    const current = (await getThread(deps, a.op2, conv.id)).conversation;
    await expectDomainError(
      takeOverConversation(deps, a.op2, { conversationId: conv.id, expectedVersion: current.version - 1 }, meta('m')),
      'version_conflict',
    );
    const taken = await takeOverConversation(
      deps,
      a.op2,
      { conversationId: conv.id, expectedVersion: current.version },
      meta('m'),
    );
    expect(taken.body.assignedUserId).toBe(a.op2.userId);
    await postMessage(deps, a.op2, { conversationId: conv.id, body: 'Taking over.' }, meta('m'));

    await closeConversation(deps, a.customer, { conversationId: conv.id }, meta('m'));
    await expectDomainError(
      postMessage(deps, a.customer, { conversationId: conv.id, body: 'one more' }, meta('m')),
      'conversation_closed',
    );

    // Message text stays in the chat store: never in audit records or outbox events (which exist).
    const events = await workerPool.query<{ type: string; leaked: boolean }>(
      `SELECT type, payload::text LIKE '%MARKER-CHAT%' AS leaked FROM app.outbox_events
        WHERE workspace_id = $1 AND aggregate_id = $2`,
      [a.org.workspaceId, conv.id],
    );
    expect(events.rows.map((r) => r.type)).toContain('conversation.started.v1');
    expect(events.rows.filter((r) => r.leaked)).toHaveLength(0);
    expect(
      await readAs(a.org, `SELECT 1 FROM app.audit_events WHERE metadata::text LIKE '%MARKER-CHAT%'`),
    ).toHaveLength(0);
  });

  it('hides a conversation from other customers of the same workspace', async () => {
    const conv = (await startConversation(deps, a.customer, { topic: 'general', body: 'Private question' }, meta('c')))
      .body;
    await expectDomainError(getThread(deps, a.customer2, conv.id), 'conversation_not_found');
    await expectDomainError(
      postMessage(deps, a.customer2, { conversationId: conv.id, body: 'hijack' }, meta('m')),
      'conversation_not_found',
    );
    await expectDomainError(
      closeConversation(deps, a.customer2, { conversationId: conv.id }, meta('m')),
      'conversation_not_found',
    );
    expect((await listMyConversations(deps, a.customer2)).map((c) => c.id)).not.toContain(conv.id);
    await expectDomainError(listInbox(deps, a.customer), 'permission_denied');
  });

  it('limits open conversations and message rate per sender (429)', async () => {
    const ids: string[] = [];
    for (let i = 0; i < CHAT_LIMITS.openConversationsPerCustomer; i++) {
      ids.push(
        (await startConversation(deps, a.customer3, { topic: 'general', body: `q${String(i)}` }, meta('c'))).body.id,
      );
    }
    const tooMany = await expectDomainError(
      startConversation(deps, a.customer3, { topic: 'general', body: 'one more' }, meta('c')),
      'too_many_open_conversations',
    );
    expect(tooMany.status).toBe(429);
    const target = ids[0] ?? '';
    for (let i = ids.length; i < CHAT_LIMITS.messagesPerMinute; i++) {
      await postMessage(deps, a.customer3, { conversationId: target, body: `m${String(i)}` }, meta('m'));
    }
    const limited = await expectDomainError(
      postMessage(deps, a.customer3, { conversationId: target, body: 'flood' }, meta('m')),
      'chat_rate_limited',
    );
    expect(limited.status).toBe(429);
  });

  it('keeps messages append-only for the runtime role', async () => {
    await expect(
      withContext(
        runtimePool,
        { tenantId: a.org.tenantId, workspaceId: a.org.workspaceId, userId: a.owner.userId },
        (tx) =>
          tx.query(`UPDATE app.conversation_messages SET body = 'changed' WHERE workspace_id = $1`, [
            a.org.workspaceId,
          ]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('operational overview and team isolation', () => {
  it('counts what needs attention today, for leads only', async () => {
    const overview = await getOperationalOverview(deps, a.lead);
    expect(overview.timeZone).toBe('Europe/Zagreb');
    expect(overview.tasks?.open).toBeGreaterThanOrEqual(2);
    expect(overview.tasks?.overdue).toBeGreaterThanOrEqual(1);
    expect(overview.chatsWaiting).toBeGreaterThanOrEqual(1);
    // mod.orders is not enabled in this workspace (TEAM_MODULES): no number is shown for it.
    expect(overview.orders).toBeNull();
    await expectDomainError(getOperationalOverview(deps, a.op1), 'permission_denied');
    await expectDomainError(getOperationalOverview(deps, a.customer), 'permission_denied');
  });

  it('uses the local calendar day, including the 23-hour DST spring-forward day', async () => {
    const dstDeps = { ...deps, now: () => new Date('2027-03-28T12:00:00Z') };
    const overview = await getOperationalOverview(dstDeps, a.lead);
    expect(overview.day).toEqual({ from: '2027-03-27T23:00:00.000Z', to: '2027-03-28T22:00:00.000Z' });
    const shiftDeps = { ...deps, now: () => new Date(at(0, 12)) };
    expect((await getOperationalOverview(shiftDeps, a.owner)).shiftsToday).toBeGreaterThanOrEqual(3);
  });

  it('is denied when the module is not enabled for the workspace', async () => {
    const off = depsFor({ [a.org.workspaceId]: ['mod.customer-profiles'] });
    await expectDomainError(createEmployee(off, a.owner, { displayName: 'X' }, meta('e')), 'module_not_enabled');
    await expectDomainError(createTask(off, a.lead, { title: 'X' }, meta('t')), 'module_not_enabled');
    await expectDomainError(
      startConversation(off, a.customer, { topic: 'general', body: 'x' }, meta('c')),
      'module_not_enabled',
    );
    // Reads refuse too (review finding R1), and the overview shows no number for a disabled module.
    await expectDomainError(listRoster(off, a.owner, at(0, 0), at(7, 0)), 'module_not_enabled');
    await expectDomainError(listTasks(off, a.owner), 'module_not_enabled');
    await expectDomainError(listInbox(off, a.op2), 'module_not_enabled');
    const partial = await getOperationalOverview(depsFor({ [a.org.workspaceId]: ['mod.task-management'] }), a.lead);
    expect(partial.tasks?.open).toBeGreaterThanOrEqual(2);
    expect(partial.orders).toBeNull();
    expect(partial.appointmentsToday).toBeNull();
    expect(partial.shiftsToday).toBeNull();
    expect(partial.chatsWaiting).toBeNull();
    expect(partial.lowStockItems).toBeNull();
  });

  it('never resolves workspace A objects from workspace B', async () => {
    const roster = await listRoster(deps, a.owner, at(0, 0), at(7, 0));
    const shift = roster[0];
    const tasks = await listTasks(deps, a.owner);
    const inbox = await listInbox(deps, a.op2);
    expect(shift && tasks[0] && inbox[0]).toBeTruthy();
    if (!shift || !tasks[0] || !inbox[0]) return;
    await expectDomainError(
      planShift(deps, b.owner, { employeeId: shift.employeeId, startsAt: at(5, 8), endsAt: at(5, 9) }, meta('x')),
      'employee_not_found',
    );
    await expectDomainError(
      changeShift(deps, b.owner, { shiftId: shift.id, expectedVersion: shift.version, cancel: true }, meta('x')),
      'shift_not_found',
    );
    await expectDomainError(
      transitionTask(
        deps,
        b.lead,
        { taskId: tasks[0].id, expectedVersion: tasks[0].version, action: 'cancel' },
        meta('x'),
      ),
      'task_not_found',
    );
    await expectDomainError(getThread(deps, b.op1, inbox[0].id), 'conversation_not_found');
    await expectDomainError(
      takeOverConversation(deps, b.op1, { conversationId: inbox[0].id, expectedVersion: inbox[0].version }, meta('x')),
      'conversation_not_found',
    );
    expect(await listInbox(deps, b.op1)).toEqual([]);
    expect(await listTasks(deps, b.owner)).toEqual([]);
  });

  it('forces RLS on every team table and shows no workspace A row inside B', async () => {
    const rows = await readAs<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      a.org,
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE relnamespace = 'app'::regnamespace AND relname = ANY($1)`,
      [TEAM_TABLES],
    );
    expect(rows).toHaveLength(TEAM_TABLES.length);
    for (const r of rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);
    for (const table of TEAM_TABLES) {
      const own = await readAs(a.org, `SELECT 1 FROM app.${table} WHERE workspace_id = $1 LIMIT 1`, [
        a.org.workspaceId,
      ]);
      expect([table, own.length]).toEqual([table, 1]);
      const leaked = await readAs(b.org, `SELECT 1 FROM app.${table} WHERE workspace_id = $1`, [a.org.workspaceId]);
      expect([table, leaked.length]).toEqual([table, 0]);
    }
  });

  it('rejects a cross-workspace reference even with a forged insert in B', async () => {
    const roster = await listRoster(deps, a.owner, at(0, 0), at(7, 0));
    const employeeA = roster[0]?.employeeId ?? '';
    await expect(
      withContext(
        runtimePool,
        { tenantId: b.org.tenantId, workspaceId: b.org.workspaceId, userId: b.owner.userId },
        (tx) =>
          tx.query(
            `INSERT INTO app.shifts (tenant_id, workspace_id, id, employee_id, starts_at, ends_at, created_by)
             VALUES ($1, $2, gen_random_uuid(), $3, $4, $5, $6)`,
            [b.org.tenantId, b.org.workspaceId, employeeA, at(6, 8), at(6, 9), b.owner.userId],
          ),
      ),
    ).rejects.toThrow(/foreign key/);
  });
});
