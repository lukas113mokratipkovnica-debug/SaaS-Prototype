import type { WorkspaceActor } from '@saas/authorization';
import type { ModuleDeps } from '@saas/module-kernel';
import { loadSettings, requirePermission, runQuery } from '@saas/module-kernel';
import { countConfirmedBookings } from '@saas/mod-booking';
import { countLowStock } from '@saas/mod-inventory';
import { openOrderCounts } from '@saas/mod-orders';
import { countPlannedShifts } from '@saas/mod-staff';
import { taskCounts } from '@saas/mod-tasks';
import { countWaitingConversations } from '@saas/mod-webchat';

/**
 * Operational overview for staff: what needs attention today. It is a read-only view composed from
 * each module's own interface (no direct reads of another module's tables), returns counts only
 * (no personal data), and is computed in one workspace transaction so all numbers are consistent.
 * "Today" is the current calendar day in the workspace's IANA time zone, so the day boundaries are
 * correct on DST changes. It is not a catalog module; Business Analytics (#43) stays `proposed`.
 */
export interface OperationalOverview {
  timeZone: string;
  day: { from: string; to: string };
  orders: { submitted: number; confirmed: number; inProgress: number };
  appointmentsToday: number;
  shiftsToday: number;
  tasks: { open: number; overdue: number };
  chatsWaiting: number;
  lowStockItems: number;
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
    const orders = await openOrderCounts(tx, actor.workspaceId);
    const appointmentsToday = await countConfirmedBookings(tx, actor.workspaceId, day.day_start, day.day_end);
    const shiftsToday = await countPlannedShifts(tx, actor.workspaceId, day.day_start, day.day_end);
    const tasks = await taskCounts(tx, actor.workspaceId, now);
    const chatsWaiting = await countWaitingConversations(tx, actor.workspaceId);
    const lowStockItems = await countLowStock(tx, actor.workspaceId);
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
