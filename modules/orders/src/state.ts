/**
 * Order state machine: the single source of the allowed transitions (pure, no I/O).
 * The database CHECK only restricts the set of statuses; transitions are decided here.
 */
export const ORDER_STATUSES = ['submitted', 'confirmed', 'in_progress', 'completed', 'cancelled', 'rejected'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type OrderAction = 'confirm' | 'reject' | 'start' | 'complete' | 'cancel';

const TRANSITIONS: Readonly<Record<OrderAction, { from: readonly OrderStatus[]; to: OrderStatus }>> = {
  confirm: { from: ['submitted'], to: 'confirmed' },
  reject: { from: ['submitted'], to: 'rejected' },
  start: { from: ['confirmed'], to: 'in_progress' },
  complete: { from: ['in_progress'], to: 'completed' },
  cancel: { from: ['submitted', 'confirmed', 'in_progress'], to: 'cancelled' },
};

export type Party = 'staff' | 'customer';

export type TransitionDecision =
  | { allowed: true; to: OrderStatus; consumesStock: boolean; reversesStock: boolean }
  | { allowed: false; reason: string };

/**
 * May `party` apply `action` to an order in `from`?
 * - Staff (orders.manage) may apply any defined transition.
 * - A customer may only cancel their own order while it is still `submitted` (not yet accepted).
 * Stock is consumed on confirmation and reversed when a stock-consuming order is cancelled.
 */
export function decideTransition(
  from: OrderStatus,
  action: OrderAction,
  party: Party,
  stockConsumed: boolean,
): TransitionDecision {
  const rule = TRANSITIONS[action];
  if (!rule.from.includes(from)) return { allowed: false, reason: `cannot ${action} an order that is ${from}` };
  if (party === 'customer' && !(action === 'cancel' && from === 'submitted')) {
    return { allowed: false, reason: 'customers can only cancel orders that are not yet confirmed' };
  }
  return {
    allowed: true,
    to: rule.to,
    consumesStock: action === 'confirm',
    reversesStock: action === 'cancel' && stockConsumed,
  };
}

export function isOrderAction(value: unknown): value is OrderAction {
  return typeof value === 'string' && Object.hasOwn(TRANSITIONS, value);
}
