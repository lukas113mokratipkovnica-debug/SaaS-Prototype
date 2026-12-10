import type { WorkspaceActor } from '@saas/authorization';
import type { ModuleDeps } from '@saas/module-kernel';
import { loadSettings, requirePermission, runQuery } from '@saas/module-kernel';
import { countConfirmedBookings, MODULE_ID as BOOKING } from '@saas/mod-booking';
import { countLowStock, MODULE_ID as INVENTORY } from '@saas/mod-inventory';
import { MODULE_ID as ORDERS, openOrderCounts } from '@saas/mod-orders';
import { countPlannedShifts, MODULE_ID as STAFF } from '@saas/mod-staff';
import { MODULE_ID as TASKS, taskCounts } from '@saas/mod-tasks';
import { countWaitingConversations, MODULE_ID as WEBCHAT } from '@saas/mod-webchat';

/**
 * Operational overview for staff: what needs attention today. It is a read-only view composed from
 * each module's own interface (no direct reads of another module's tables), returns counts only
 * (no personal data), and is computed in one workspace transaction so all numbers are consistent.
 * "Today" is the current calendar day in the workspace's IANA time zone, so the day boundaries are
 * correct on DST changes. It is not a catalog module; Business Analytics (#43) stays `proposed`.
 * A count is `null` when its module is not enabled for the workspace (entitlement gate, ADR-0020
 * §7), so a disabled module is never shown as a number.
 */
export interface OperationalOverview {
  timeZone: string;
  day: { from: string; to: string };
  orders: { submitted: number; confirmed: number; inProgress: number } | null;
  appointmentsToday: number | null;
  shiftsToday: number | null;
  tasks: { open: number; overdue: number } | null;
  chatsWaiting: number | null;
  lowStockItems: number | null;
}

export async function getOperationalOverview(deps: ModuleDeps, actor: WorkspaceActor): Promise<OperationalOverview> {
  requirePermission(actor, 'overview.read');
  const now = deps.now?.() ?? new Date();
  return runQuery(deps, actor, async (tx) => {
    const settings = await loadSettings(tx, actor.workspaceId);
    const { rows } = await tx.query<{ day_start: Date; day_end: Date }>(
      `SELECT (d AT TIME ZONE $1) AS day_start, ((d + interval '1 day') AT TIME ZONE $1) AS day_end
         FROM (SELECT date_trunc('day', $2::timestamptz AT TIME ZONE $1) AS d) x`,
      [settings.timeZone, now],
    );
    const day = rows[0];
    if (!day) throw new Error('day bounds query returned no row');
    // Sequential on purpose: one transaction runs one query at a time.
    const ws = actor.workspaceId;
    const when = async <T>(moduleId: string, read: () => Promise<T>): Promise<T | null> =>
      (await deps.entitlements.isEnabled(tx, ws, moduleId)) ? read() : null;
    const orders = await when(ORDERS, () => openOrderCounts(tx, ws));
    const appointmentsToday = await when(BOOKING, () => countConfirmedBookings(tx, ws, day.day_start, day.day_end));
    const shiftsToday = await when(STAFF, () => countPlannedShifts(tx, ws, day.day_start, day.day_end));
    const tasks = await when(TASKS, () => taskCounts(tx, ws, now));
    const chatsWaiting = await when(WEBCHAT, () => countWaitingConversations(tx, ws));
    const lowStockItems = await when(INVENTORY, () => countLowStock(tx, ws));
    return {
      timeZone: settings.timeZone,
      day: { from: day.day_start.toISOString(), to: day.day_end.toISOString() },
      orders,
      appointmentsToday,
      shiftsToday,
      tasks,
      chatsWaiting,
      lowStockItems,
    };
  });
}
