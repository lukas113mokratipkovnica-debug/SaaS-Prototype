import type { SlaReport } from '@saas/durable-tasks';

/**
 * F5 metrics in the Prometheus text exposition format (version 0.0.4), rendered from the
 * supervisor's SLA report at scrape time. A handful of gauges needs no client library: the
 * format is a few lines per series, and the numbers already come from one database read.
 *
 * Labels carry only platform-defined values: task kind (validated by the schema, defined in
 * code), zone, worker state and incident severity. No workspace, tenant, task or worker id is
 * ever a label, so a scrape reveals no tenant and the series count stays bounded.
 */

export const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

/** Every state and severity the schema allows, so an absent group is reported as 0, not missing. */
const WORKER_STATES = ['healthy', 'degraded', 'in_therapy', 'quarantined', 'dead'] as const;
const SEVERITIES = ['info', 'warning', 'critical'] as const;

type Labels = Record<string, string>;

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function formatValue(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return '+Inf';
  if (value === -Infinity) return '-Inf';
  return String(value);
}

class Exposition {
  private readonly lines: string[] = [];

  gauge(name: string, help: string, samples: { labels?: Labels; value: number }[]): void {
    this.lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
    for (const { labels, value } of samples) {
      const pairs = Object.entries(labels ?? {}).map(([k, v]) => `${k}="${escapeLabel(v)}"`);
      const series = pairs.length === 0 ? name : `${name}{${pairs.join(',')}}`;
      this.lines.push(`${series} ${formatValue(value)}`);
    }
  }

  toString(): string {
    return `${this.lines.join('\n')}\n`;
  }
}

export function renderMetrics(report: SlaReport): string {
  const out = new Exposition();
  out.gauge(
    'saas_durable_tasks',
    'Unfinished durable tasks by kind and status.',
    report.queues.flatMap((q) => [
      { labels: { kind: q.kind, status: 'queued' }, value: q.queued },
      { labels: { kind: q.kind, status: 'retry_wait' }, value: q.retryWait },
      { labels: { kind: q.kind, status: 'running' }, value: q.running },
    ]),
  );
  out.gauge(
    'saas_durable_task_oldest_queued_seconds',
    'Age of the oldest queued task by kind.',
    report.queues
      .filter((q) => q.oldestQueuedSeconds !== null)
      .map((q) => ({ labels: { kind: q.kind }, value: q.oldestQueuedSeconds ?? 0 })),
  );
  out.gauge('saas_durable_tasks_stuck', 'Running tasks whose heartbeat is older than their lease window.', [
    { value: report.stuck },
  ]);
  out.gauge('saas_durable_tasks_overdue', 'Unfinished tasks past their deadline.', [{ value: report.overdue }]);
  out.gauge('saas_durable_tasks_dead_letter', 'Tasks in the dead letter state, waiting for replay.', [
    { value: report.deadLetter },
  ]);
  out.gauge('saas_durable_tasks_unknown_outcome', 'Tasks whose external effect needs reconciliation.', [
    { value: report.unknownOutcome },
  ]);
  out.gauge('saas_durable_task_workspaces_waiting', 'Workspaces with queued work.', [
    { value: report.workspacesWaiting },
  ]);
  out.gauge('saas_durable_task_max_queued_per_workspace', 'Largest number of queued tasks one workspace holds.', [
    { value: report.maxQueuedPerWorkspace },
  ]);

  const zones = [...new Set(report.workers.map((w) => w.zone))].sort();
  out.gauge(
    'saas_worker_nodes',
    'Registered worker nodes by zone and health state.',
    zones.flatMap((zone) =>
      WORKER_STATES.map((state) => ({
        labels: { zone, state },
        value: report.workers.find((w) => w.zone === zone && w.state === state)?.count ?? 0,
      })),
    ),
  );
  out.gauge(
    'saas_worker_resource_pressure',
    'Mean recent resource pressure (0 to 1) of worker nodes by zone and health state.',
    report.workers
      .filter((w) => w.pressure !== null)
      .map((w) => ({ labels: { zone: w.zone, state: w.state }, value: w.pressure ?? 0 })),
  );
  out.gauge(
    'saas_incidents_open',
    'Open incidents by severity.',
    SEVERITIES.map((severity) => ({
      labels: { severity },
      value: report.openIncidents.find((i) => i.severity === severity)?.count ?? 0,
    })),
  );
  return out.toString();
}
