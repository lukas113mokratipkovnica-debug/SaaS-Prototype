import type { SlaReport } from '@saas/durable-tasks';
import { describe, expect, it } from 'vitest';
import { renderMetrics } from './metrics.js';

const EMPTY: SlaReport = {
  queues: [],
  stuck: 0,
  overdue: 0,
  deadLetter: 0,
  unknownOutcome: 0,
  workspacesWaiting: 0,
  maxQueuedPerWorkspace: 0,
  workers: [],
  openIncidents: [],
};

/** Sample lines only (no comments), as `name{labels} value`. */
function samples(text: string): string[] {
  return text.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
}

describe('F5 metrics exposition', () => {
  it('renders every gauge with HELP and TYPE, and zero for absent incident severities', () => {
    const text = renderMetrics(EMPTY);
    expect(text.endsWith('\n')).toBe(true);
    for (const name of [
      'saas_durable_tasks',
      'saas_durable_task_oldest_queued_seconds',
      'saas_durable_tasks_stuck',
      'saas_durable_tasks_overdue',
      'saas_durable_tasks_dead_letter',
      'saas_durable_tasks_unknown_outcome',
      'saas_durable_task_workspaces_waiting',
      'saas_durable_task_max_queued_per_workspace',
      'saas_worker_nodes',
      'saas_worker_resource_pressure',
      'saas_incidents_open',
    ]) {
      expect(text).toContain(`# TYPE ${name} gauge\n`);
      expect(text).toMatch(new RegExp(`# HELP ${name} \\S`));
    }
    expect(samples(text)).toEqual([
      'saas_durable_tasks_stuck 0',
      'saas_durable_tasks_overdue 0',
      'saas_durable_tasks_dead_letter 0',
      'saas_durable_tasks_unknown_outcome 0',
      'saas_durable_task_workspaces_waiting 0',
      'saas_durable_task_max_queued_per_workspace 0',
      'saas_incidents_open{severity="info"} 0',
      'saas_incidents_open{severity="warning"} 0',
      'saas_incidents_open{severity="critical"} 0',
    ]);
  });

  it('reports queues, workers per state and pressure, skipping unknown ages and pressures', () => {
    const text = renderMetrics({
      ...EMPTY,
      queues: [
        { kind: 'billing.invoice_send', queued: 3, retryWait: 1, running: 2, oldestQueuedSeconds: 12.5 },
        { kind: 'crm.sync', queued: 0, retryWait: 2, running: 0, oldestQueuedSeconds: null },
      ],
      stuck: 1,
      deadLetter: 4,
      workers: [
        { zone: 'zone-a', state: 'healthy', count: 2, pressure: 0.25 },
        { zone: 'zone-a', state: 'quarantined', count: 1, pressure: null },
      ],
      openIncidents: [{ severity: 'critical', count: 2 }],
    });
    const lines = samples(text);
    expect(lines).toContain('saas_durable_tasks{kind="billing.invoice_send",status="queued"} 3');
    expect(lines).toContain('saas_durable_tasks{kind="billing.invoice_send",status="retry_wait"} 1');
    expect(lines).toContain('saas_durable_tasks{kind="billing.invoice_send",status="running"} 2');
    expect(lines).toContain('saas_durable_task_oldest_queued_seconds{kind="billing.invoice_send"} 12.5');
    expect(lines.filter((l) => l.startsWith('saas_durable_task_oldest_queued_seconds'))).toHaveLength(1);
    expect(lines).toContain('saas_durable_tasks_stuck 1');
    expect(lines).toContain('saas_durable_tasks_dead_letter 4');
    // Every schema state is reported per zone, so "no healthy worker" is a 0, not a missing series.
    expect(lines.filter((l) => l.startsWith('saas_worker_nodes{'))).toEqual([
      'saas_worker_nodes{zone="zone-a",state="healthy"} 2',
      'saas_worker_nodes{zone="zone-a",state="degraded"} 0',
      'saas_worker_nodes{zone="zone-a",state="in_therapy"} 0',
      'saas_worker_nodes{zone="zone-a",state="quarantined"} 1',
      'saas_worker_nodes{zone="zone-a",state="dead"} 0',
    ]);
    expect(lines.filter((l) => l.startsWith('saas_worker_resource_pressure'))).toEqual([
      'saas_worker_resource_pressure{zone="zone-a",state="healthy"} 0.25',
    ]);
    expect(lines).toContain('saas_incidents_open{severity="critical"} 2');
  });

  it('escapes label values so a value cannot add a label or a line', () => {
    const text = renderMetrics({
      ...EMPTY,
      queues: [{ kind: 'a"b\\c\nd', queued: 1, retryWait: 0, running: 0, oldestQueuedSeconds: null }],
    });
    expect(samples(text)).toContain('saas_durable_tasks{kind="a\\"b\\\\c\\nd",status="queued"} 1');
    expect(text.split('\n').some((line) => line.startsWith('d"'))).toBe(false);
  });
});
