import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';
import { z } from 'zod';

/**
 * Incidents (F5-05). Two sources: the supervisor (quarantine, death, restart storm) and
 * Alertmanager webhooks. At most one open incident per dedup key; repeats bump `occurrences`.
 * Platform-level table, app_worker only. Incidents hold labels, never business payloads.
 *
 * The webhook contract follows the Alertmanager `webhook_config` payload (version "4"), see
 * docs/coordination/source-research/F05/F5-05-alert-routing (prometheus/alertmanager at 4409c7b,
 * Apache-2.0). Only the fields we use are validated; unknown fields are ignored.
 */

export type Severity = 'info' | 'warning' | 'critical';

export interface IncidentSignal {
  dedupKey: string;
  source: 'alertmanager' | 'supervisor';
  severity: Severity;
  title: string;
  labels?: Record<string, string>;
}

const LABEL_KEY = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const MAX_LABELS = 30;

/** Keep at most 30 well-formed labels with short string values. */
export function sanitizeLabels(labels: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(labels)) {
    if (Object.keys(out).length >= MAX_LABELS) break;
    if (!LABEL_KEY.test(key) || typeof value !== 'string') continue;
    out[key] = value.slice(0, 200);
  }
  return out;
}

/** Open an incident or count a repeat of the open one (in the caller's worker transaction). */
export async function openIncident(tx: Tx, signal: IncidentSignal): Promise<{ id: string; created: boolean }> {
  const r = await tx.query<{ id: string; created: boolean }>(
    `INSERT INTO app.incidents (id, dedup_key, source, severity, title, labels)
     VALUES ($1, left($2, 300), $3, $4, left($5, 200), $6)
     ON CONFLICT (dedup_key) WHERE status = 'open' DO UPDATE
        SET occurrences = app.incidents.occurrences + 1, last_seen_at = now(),
            severity = CASE WHEN array_position(ARRAY['info', 'warning', 'critical'], EXCLUDED.severity)
                                 > array_position(ARRAY['info', 'warning', 'critical'], app.incidents.severity)
                            THEN EXCLUDED.severity ELSE app.incidents.severity END
     RETURNING id, (xmax = 0) AS created`,
    [
      randomUUID(),
      signal.dedupKey,
      signal.source,
      signal.severity,
      signal.title,
      JSON.stringify(sanitizeLabels(signal.labels ?? {})),
    ],
  );
  const row = r.rows[0];
  if (!row) throw new Error('incident not recorded');
  return row;
}

export async function resolveIncident(tx: Tx, dedupKey: string): Promise<boolean> {
  const r = await tx.query(
    `UPDATE app.incidents SET status = 'resolved', resolved_at = now(), last_seen_at = now()
      WHERE dedup_key = $1 AND status = 'open'`,
    [dedupKey],
  );
  return r.rowCount === 1;
}

// --- Alertmanager webhook -----------------------------------------------------------------------

const AlertSchema = z.object({
  status: z.enum(['firing', 'resolved']),
  labels: z.record(z.string(), z.string()),
  fingerprint: z.string().min(1).max(64),
});

export const AlertmanagerWebhookSchema = z.object({
  version: z.literal('4'),
  groupKey: z.string().max(1000),
  status: z.enum(['firing', 'resolved']),
  receiver: z.string().max(200),
  alerts: z.array(AlertSchema).max(500),
});
export type AlertmanagerWebhook = z.infer<typeof AlertmanagerWebhookSchema>;

function severityOf(labels: Record<string, string>): Severity {
  const s = labels.severity;
  return s === 'critical' || s === 'warning' ? s : 'info';
}

export interface IngestResult {
  opened: number;
  repeated: number;
  resolved: number;
}

/**
 * Validate and apply an Alertmanager webhook body (worker pool). Throws a ZodError on an invalid
 * body; the HTTP layer maps it to 400. Authentication is the route's job (verifyBearer).
 */
export async function ingestAlertmanagerWebhook(pool: Pool, body: unknown): Promise<IngestResult> {
  const payload = AlertmanagerWebhookSchema.parse(body);
  return withContext(pool, {}, async (tx) => {
    const result: IngestResult = { opened: 0, repeated: 0, resolved: 0 };
    for (const alert of payload.alerts) {
      const dedupKey = `alertmanager:${alert.fingerprint}`;
      if (alert.status === 'resolved') {
        if (await resolveIncident(tx, dedupKey)) result.resolved += 1;
        continue;
      }
      const { created } = await openIncident(tx, {
        dedupKey,
        source: 'alertmanager',
        severity: severityOf(alert.labels),
        title: alert.labels.alertname ?? 'unnamed alert',
        labels: alert.labels,
      });
      if (created) result.opened += 1;
      else result.repeated += 1;
    }
    return result;
  });
}

/**
 * Constant-time check of an `Authorization: Bearer <token>` header against the configured token
 * (Alertmanager http_config.authorization with credentials_file). Compares SHA-256 digests so
 * different lengths leak nothing.
 */
export function verifyBearer(header: string | undefined, expectedToken: string): boolean {
  if (expectedToken.length < 32) throw new Error('webhook token must be at least 32 characters');
  if (header === undefined || !header.startsWith('Bearer ')) return false;
  const given = createHash('sha256').update(header.slice('Bearer '.length)).digest();
  const expected = createHash('sha256').update(expectedToken).digest();
  return timingSafeEqual(given, expected);
}
