/** Task lifecycle (#33). Pure, so the rules are unit-testable without a database. */
export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled';
export type TaskAction = 'start' | 'finish' | 'reopen' | 'cancel';
/** `manager`: holds tasks.manage. `assignee`: holds tasks.work and the task is assigned to them. */
export type TaskParty = 'manager' | 'assignee';

const TRANSITIONS: Readonly<
  Record<TaskAction, { from: readonly TaskStatus[]; to: TaskStatus; parties: readonly TaskParty[] }>
> = {
  start: { from: ['open'], to: 'in_progress', parties: ['manager', 'assignee'] },
  finish: { from: ['open', 'in_progress'], to: 'done', parties: ['manager', 'assignee'] },
  reopen: { from: ['done', 'in_progress'], to: 'open', parties: ['manager', 'assignee'] },
  cancel: { from: ['open', 'in_progress'], to: 'cancelled', parties: ['manager'] },
};

export function isTaskAction(value: unknown): value is TaskAction {
  return typeof value === 'string' && Object.hasOwn(TRANSITIONS, value);
}

export type TaskDecision =
  { ok: true; to: TaskStatus } | { ok: false; reason: 'not_allowed_from_status' | 'not_allowed_for_party' };

export function decideTaskTransition(from: TaskStatus, action: TaskAction, party: TaskParty): TaskDecision {
  const rule = TRANSITIONS[action];
  if (!rule.parties.includes(party)) return { ok: false, reason: 'not_allowed_for_party' };
  if (!rule.from.includes(from)) return { ok: false, reason: 'not_allowed_from_status' };
  return { ok: true, to: rule.to };
}
