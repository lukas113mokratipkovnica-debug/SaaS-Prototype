import { describe, expect, it } from 'vitest';
import { decideTaskTransition, isTaskAction } from './state.js';

describe('task lifecycle', () => {
  it('lets an assignee start, finish and reopen their task', () => {
    expect(decideTaskTransition('open', 'start', 'assignee')).toEqual({ ok: true, to: 'in_progress' });
    expect(decideTaskTransition('in_progress', 'finish', 'assignee')).toEqual({ ok: true, to: 'done' });
    expect(decideTaskTransition('done', 'reopen', 'assignee')).toEqual({ ok: true, to: 'open' });
  });

  it('reserves cancellation for managers', () => {
    expect(decideTaskTransition('open', 'cancel', 'assignee')).toEqual({ ok: false, reason: 'not_allowed_for_party' });
    expect(decideTaskTransition('open', 'cancel', 'manager')).toEqual({ ok: true, to: 'cancelled' });
  });

  it('treats cancelled and done as closed for work actions', () => {
    for (const action of ['start', 'finish', 'reopen', 'cancel'] as const) {
      expect(decideTaskTransition('cancelled', action, 'manager').ok).toBe(false);
    }
    expect(decideTaskTransition('done', 'start', 'manager')).toEqual({ ok: false, reason: 'not_allowed_from_status' });
    expect(decideTaskTransition('done', 'cancel', 'manager')).toEqual({ ok: false, reason: 'not_allowed_from_status' });
  });

  it('rejects unknown and prototype action names', () => {
    expect(isTaskAction('start')).toBe(true);
    expect(isTaskAction('__proto__')).toBe(false);
    expect(isTaskAction('toString')).toBe(false);
    expect(isTaskAction(3)).toBe(false);
  });
});
