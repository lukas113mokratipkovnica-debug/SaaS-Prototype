// F5-05 incident intake from Alertmanager webhooks against a real PostgreSQL. SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import { withContext } from '@saas/db';
import { ingestAlertmanagerWebhook } from '@saas/durable-tasks';
import { afterAll, describe, expect, it } from 'vitest';
import { runtime, worker } from './fixtures.js';

afterAll(async () => {
  await runtime.end();
  await worker.end();
});

function payload(status: 'firing' | 'resolved', fingerprint: string, severity = 'warning') {
  return {
    version: '4',
    groupKey: '{}:{alertname="DurableTaskQueueAge"}',
    status,
    receiver: 'saas-incidents',
    alerts: [
      {
        status,
        labels: { alertname: 'DurableTaskQueueAge', severity, 'not a label': 'x' },
        annotations: { summary: 'queue age above 5 minutes' },
        fingerprint,
      },
    ],
  };
}

async function incidents(fingerprint: string) {
  return withContext(worker, {}, async (tx) => {
    const r = await tx.query<{ status: string; occurrences: number; severity: string; labels: Record<string, string> }>(
      `SELECT status, occurrences, severity, labels FROM app.incidents WHERE dedup_key = $1 ORDER BY first_seen_at`,
      [`alertmanager:${fingerprint}`],
    );
    return r.rows;
  });
}

describe('alertmanager intake', () => {
  it('deduplicates repeats, escalates severity, resolves, and reopens as a new incident', async () => {
    const fp = randomUUID().slice(0, 16);
    expect(await ingestAlertmanagerWebhook(worker, payload('firing', fp))).toEqual({
      opened: 1,
      repeated: 0,
      resolved: 0,
    });
    expect(await ingestAlertmanagerWebhook(worker, payload('firing', fp, 'critical'))).toEqual({
      opened: 0,
      repeated: 1,
      resolved: 0,
    });
    expect(await incidents(fp)).toEqual([
      {
        status: 'open',
        occurrences: 2,
        severity: 'critical',
        labels: { alertname: 'DurableTaskQueueAge', severity: 'warning' },
      },
    ]);
    expect(await ingestAlertmanagerWebhook(worker, payload('resolved', fp))).toEqual({
      opened: 0,
      repeated: 0,
      resolved: 1,
    });
    await ingestAlertmanagerWebhook(worker, payload('firing', fp));
    expect((await incidents(fp)).map((i) => i.status)).toEqual(['resolved', 'open']);
  });

  it('rejects malformed bodies without writing', async () => {
    const fp = randomUUID().slice(0, 16);
    await expect(ingestAlertmanagerWebhook(worker, { ...payload('firing', fp), version: '3' })).rejects.toThrow();
    await expect(ingestAlertmanagerWebhook(worker, { alerts: 'x' })).rejects.toThrow();
    expect(await incidents(fp)).toEqual([]);
  });
});
