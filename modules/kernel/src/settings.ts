import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps } from './context.js';
import { recordEffect, runCommand, runQuery } from './context.js';
import { notFound, validation, DomainError } from './errors.js';
import { assertCurrency } from './money.js';
import { requirePermission } from './permissions.js';

/**
 * Workspace operations settings: time zone, currency, order acceptance and booking rules, and
 * opening hours. Industry-neutral; every value is configured per workspace (no hard-coded
 * opening times, currency or sector assumptions).
 */
export interface OperationsSettings {
  timeZone: string;
  currency: string;
  ordersAutoAccept: boolean;
  maxOrderLines: number;
  bookingSlotMinutes: number;
  bookingMinNoticeMinutes: number;
  bookingHorizonDays: number;
  customerCancelCutoffMinutes: number;
  reminderLeadMinutes: number;
  version: number;
}

interface SettingsRow {
  time_zone: string;
  currency: string;
  orders_auto_accept: boolean;
  max_order_lines: number;
  booking_slot_minutes: number;
  booking_min_notice_minutes: number;
  booking_horizon_days: number;
  customer_cancel_cutoff_minutes: number;
  reminder_lead_minutes: number;
  version: number;
}

function toSettings(r: SettingsRow): OperationsSettings {
  return {
    timeZone: r.time_zone,
    currency: r.currency,
    ordersAutoAccept: r.orders_auto_accept,
    maxOrderLines: r.max_order_lines,
    bookingSlotMinutes: r.booking_slot_minutes,
    bookingMinNoticeMinutes: r.booking_min_notice_minutes,
    bookingHorizonDays: r.booking_horizon_days,
    customerCancelCutoffMinutes: r.customer_cancel_cutoff_minutes,
    reminderLeadMinutes: r.reminder_lead_minutes,
    version: r.version,
  };
}

/** Settings of the current workspace (read in the command transaction; not locked, so a concurrent settings change applies from the next command). */
export async function loadSettings(tx: Tx, workspaceId: string): Promise<OperationsSettings> {
  const { rows } = await tx.query<SettingsRow>(
    `SELECT time_zone, currency, orders_auto_accept, max_order_lines, booking_slot_minutes,
            booking_min_notice_minutes, booking_horizon_days, customer_cancel_cutoff_minutes,
            reminder_lead_minutes, version
       FROM app.operations_settings WHERE workspace_id = $1`,
    [workspaceId],
  );
  const row = rows[0];
  if (!row)
    throw new DomainError('not_configured', 'operations_not_configured', 'operations settings are not configured');
  return toSettings(row);
}

export function isValidTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(name);
  } catch {
    return false;
  }
}

export type SettingsInput = Omit<OperationsSettings, 'version'>;

function validateSettings(input: SettingsInput): void {
  if (!isValidTimeZone(input.timeZone)) throw validation('invalid_time_zone', 'unknown IANA time zone');
  assertCurrency(input.currency);
  const ints: [keyof SettingsInput, number, number][] = [
    ['maxOrderLines', 1, 500],
    ['bookingMinNoticeMinutes', 0, 10080],
    ['bookingHorizonDays', 1, 365],
    ['customerCancelCutoffMinutes', 0, 10080],
    ['reminderLeadMinutes', 15, 10080],
  ];
  for (const [key, min, max] of ints) {
    const v = input[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      throw validation('invalid_setting', `${key} must be an integer between ${min} and ${max}`, { field: key });
    }
  }
  if (![5, 10, 15, 20, 30, 60].includes(input.bookingSlotMinutes)) {
    throw validation('invalid_setting', 'bookingSlotMinutes must be one of 5, 10, 15, 20, 30, 60');
  }
}

/** Create or replace the workspace's operations settings (owner/manager). */
export async function configureOperations(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: SettingsInput,
  meta: CommandMeta,
) {
  requirePermission(actor, 'operations.configure');
  validateSettings(input);
  return runCommand(deps, actor, 'operations.configure', meta, input, async (tx) => {
    const values = [
      actor.tenantId,
      actor.workspaceId,
      input.timeZone,
      input.currency,
      input.ordersAutoAccept,
      input.maxOrderLines,
      input.bookingSlotMinutes,
      input.bookingMinNoticeMinutes,
      input.bookingHorizonDays,
      input.customerCancelCutoffMinutes,
      input.reminderLeadMinutes,
    ];
    const { rows } = await tx.query<SettingsRow>(
      `INSERT INTO app.operations_settings (tenant_id, workspace_id, time_zone, currency, orders_auto_accept,
         max_order_lines, booking_slot_minutes, booking_min_notice_minutes, booking_horizon_days,
         customer_cancel_cutoff_minutes, reminder_lead_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (workspace_id) DO UPDATE SET time_zone = EXCLUDED.time_zone, currency = EXCLUDED.currency,
         orders_auto_accept = EXCLUDED.orders_auto_accept, max_order_lines = EXCLUDED.max_order_lines,
         booking_slot_minutes = EXCLUDED.booking_slot_minutes,
         booking_min_notice_minutes = EXCLUDED.booking_min_notice_minutes,
         booking_horizon_days = EXCLUDED.booking_horizon_days,
         customer_cancel_cutoff_minutes = EXCLUDED.customer_cancel_cutoff_minutes,
         reminder_lead_minutes = EXCLUDED.reminder_lead_minutes,
         updated_at = now(), version = app.operations_settings.version + 1
       RETURNING time_zone, currency, orders_auto_accept, max_order_lines, booking_slot_minutes,
         booking_min_notice_minutes, booking_horizon_days, customer_cancel_cutoff_minutes,
         reminder_lead_minutes, version`,
      values,
    );
    const settings = toSettings(rows[0] as SettingsRow);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'operations.settings_changed',
      targetType: 'operations_settings',
      targetId: actor.workspaceId,
      eventType: 'operations.settings_changed.v1',
      aggregateVersion: settings.version,
      payload: { version: settings.version },
    });
    return { status: 200, body: settings };
  });
}

export function getSettings(deps: ModuleDeps, actor: WorkspaceActor): Promise<OperationsSettings> {
  return runQuery(deps, actor, (tx) => loadSettings(tx, actor.workspaceId));
}

export interface OpeningHoursEntry {
  isoWeekday: number;
  opensMinute: number;
  closesMinute: number;
}

export type HoursScope = 'orders' | 'bookings';

function validateHours(entries: readonly OpeningHoursEntry[]): void {
  if (entries.length > 50) throw validation('too_many_entries', 'at most 50 opening-hours entries');
  for (const e of entries) {
    if (
      !Number.isInteger(e.isoWeekday) ||
      e.isoWeekday < 1 ||
      e.isoWeekday > 7 ||
      !Number.isInteger(e.opensMinute) ||
      !Number.isInteger(e.closesMinute) ||
      e.opensMinute < 0 ||
      e.closesMinute > 1440 ||
      e.closesMinute <= e.opensMinute
    ) {
      throw validation('invalid_opening_hours', 'each entry needs isoWeekday 1-7 and 0 <= opens < closes <= 1440');
    }
  }
  const byDay = new Map<number, OpeningHoursEntry[]>();
  for (const e of entries) byDay.set(e.isoWeekday, [...(byDay.get(e.isoWeekday) ?? []), e]);
  for (const list of byDay.values()) {
    const sorted = [...list].sort((a, b) => a.opensMinute - b.opensMinute);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1] as OpeningHoursEntry;
      const cur = sorted[i] as OpeningHoursEntry;
      if (cur.opensMinute < prev.closesMinute) throw validation('overlapping_opening_hours', 'opening hours overlap');
    }
  }
}

/**
 * Replace the active opening hours of one scope (and resource, for bookings). Old rows are retired,
 * not deleted, so history stays auditable.
 */
export async function setOpeningHours(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { scope: HoursScope; resourceId: string | null; entries: OpeningHoursEntry[] },
  meta: CommandMeta,
) {
  requirePermission(actor, 'operations.configure');
  if (input.scope === 'orders' && input.resourceId !== null) {
    throw validation('invalid_scope', 'order hours cannot be resource-specific');
  }
  validateHours(input.entries);
  return runCommand(deps, actor, 'operations.set_opening_hours', meta, input, async (tx) => {
    if (input.resourceId !== null) {
      const { rowCount } = await tx.query(`SELECT 1 FROM app.bookable_resources WHERE workspace_id = $1 AND id = $2`, [
        actor.workspaceId,
        input.resourceId,
      ]);
      if (rowCount !== 1) throw notFound('resource');
    }
    await tx.query(
      `UPDATE app.opening_hours SET active = false
        WHERE workspace_id = $1 AND scope = $2 AND resource_id IS NOT DISTINCT FROM $3 AND active`,
      [actor.workspaceId, input.scope, input.resourceId],
    );
    for (const e of input.entries) {
      await tx.query(
        `INSERT INTO app.opening_hours (tenant_id, workspace_id, id, scope, resource_id, iso_weekday, opens_minute, closes_minute)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          actor.tenantId,
          actor.workspaceId,
          randomUUID(),
          input.scope,
          input.resourceId,
          e.isoWeekday,
          e.opensMinute,
          e.closesMinute,
        ],
      );
    }
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'operations.opening_hours_changed',
      targetType: 'opening_hours',
      targetId: input.resourceId ?? input.scope,
      eventType: 'operations.opening_hours_changed.v1',
      payload: { scope: input.scope, resourceId: input.resourceId, entries: input.entries.length },
    });
    return { status: 200, body: { scope: input.scope, resourceId: input.resourceId, entries: input.entries } };
  });
}

/**
 * Is `at` inside the workspace's active order hours, evaluated in the workspace time zone?
 * Evaluated by PostgreSQL (AT TIME ZONE), which applies the IANA rules including DST.
 */
export async function isWithinOrderHours(tx: Tx, workspaceId: string, at: Date): Promise<boolean> {
  const { rows } = await tx.query<{ open: boolean }>(
    `WITH local AS (
       SELECT ($2::timestamptz AT TIME ZONE s.time_zone) AS ts FROM app.operations_settings s WHERE s.workspace_id = $1
     )
     SELECT EXISTS (
       SELECT 1 FROM app.opening_hours h, local
        WHERE h.workspace_id = $1 AND h.scope = 'orders' AND h.active
          AND h.iso_weekday = extract(isodow FROM local.ts)
          AND extract(hour FROM local.ts) * 60 + extract(minute FROM local.ts) >= h.opens_minute
          AND extract(hour FROM local.ts) * 60 + extract(minute FROM local.ts) < h.closes_minute
     ) AS open`,
    [workspaceId, at.toISOString()],
  );
  return rows[0]?.open ?? false;
}
