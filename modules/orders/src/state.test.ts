import { describe, expect, it } from 'vitest';
import type { OrderAction, OrderStatus } from './state.js';
import { decideTransition, isOrderAction, ORDER_STATUSES } from './state.js';

const ACTIONS: OrderAction[] = ['confirm', 'reject', 'start', 'complete', 'cancel'];

describe('order state machine', () => {
  it('allows exactly the documented staff transitions', () => {
    const allowed: string[] = [];
    for (const from of ORDER_STATUSES) {
      for (const action of ACTIONS) {
        const d = decideTransition(from, action, 'staff', false);
        if (d.allowed) allowed.push(`${from} -${action}-> ${d.to}`);
      }
    }
    expect(allowed.sort()).toEqual(
      [
        'submitted -confirm-> confirmed',
        'submitted -reject-> rejected',
        'submitted -cancel-> cancelled',
        'confirmed -start-> in_progress',
        'confirmed -cancel-> cancelled',
        'in_progress -complete-> completed',
        'in_progress -cancel-> cancelled',
      ].sort(),
    );
  });

  it('treats completed, cancelled and rejected as terminal', () => {
    for (const from of ['completed', 'cancelled', 'rejected'] as OrderStatus[]) {
      for (const action of ACTIONS) expect(decideTransition(from, action, 'staff', true).allowed).toBe(false);
    }
  });

  it('lets a customer cancel only a submitted order', () => {
    expect(decideTransition('submitted', 'cancel', 'customer', false)).toMatchObject({
      allowed: true,
      to: 'cancelled',
    });
    expect(decideTransition('confirmed', 'cancel', 'customer', true).allowed).toBe(false);
    for (const action of ['confirm', 'reject', 'start', 'complete'] as OrderAction[]) {
      for (const from of ORDER_STATUSES) expect(decideTransition(from, action, 'customer', false).allowed).toBe(false);
    }
  });

  it('consumes stock on confirm and reverses it only when it was consumed', () => {
    expect(decideTransition('submitted', 'confirm', 'staff', false)).toMatchObject({
      consumesStock: true,
      reversesStock: false,
    });
    expect(decideTransition('confirmed', 'cancel', 'staff', true)).toMatchObject({
      consumesStock: false,
      reversesStock: true,
    });
    expect(decideTransition('confirmed', 'cancel', 'staff', false)).toMatchObject({ reversesStock: false });
    expect(decideTransition('submitted', 'cancel', 'staff', false)).toMatchObject({ reversesStock: false });
  });

  it('rejects unknown actions', () => {
    expect(isOrderAction('confirm')).toBe(true);
    expect(isOrderAction('delete')).toBe(false);
    expect(isOrderAction('__proto__')).toBe(false);
    expect(isOrderAction(undefined)).toBe(false);
  });
});
