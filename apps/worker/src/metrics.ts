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

/**
 * At most this many task kinds get their own series per scrape; the rest are counted in
 * `saas_durable_task_kinds_omitted`. Kinds are defined in code today, but the cap keeps a scrape
 * bounded even if kinds ever multiply, so the monitoring system cannot be flooded with series.
 */
export const MAX_KIND_SERIES = 100;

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

/**
 * Share one load between concurrent callers and reuse its result for `ttlMs` after it settles; a
 * failed load is not kept. A scraper, or several, then cause at most one report at a time and at
 * most one per `ttlMs`, however often they call.
 */
export function sharedLoad<T>(load: () => Promise<T>, ttlMs: number, now: () => number = Date.now): () => Promise<T> {
  let entry: { value: Promise<T>; expires: number } | null = null;
  return () => {
    if (entry !== null && now() < entry.expires) return entry.value;
    // Kept while the load runs: concurrent callers share it instead of starting another.
    const current = { value: load(), expires: Number.POSITIVE_INFINITY };
    entry = current;
    void current.value.then(
      () => {
        current.expires = now() + ttlMs;
      },
      () => {
        if (entry === current) entry = null;
      },
    );
    return current.value;
  };
}

const backlog = (q: SlaReport['queues'][number]): number => q.queued + q.retryWait + q.running;

export function renderMetrics(report: SlaReport, maxKinds: number = MAX_KIND_SERIES): string {
  // The largest backlogs keep their series when the cap applies; ties in kind order, so a scrape
  // is deterministic.
  const ranked = [...report.queues].sort(
    (a, b) => backlog(b) - backlog(a) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0),
  );
  const queues = ranked.slice(0, Math.max(0, maxKinds));
  const out = new Exposition();
  out.gauge(
    'saas_durable_tasks',
    'Unfinished durable tasks by kind and status.',
    queues.flatMap((q) => [
      { labels: { kind: q.kind, status: 'queued' }, value: q.queued },
      { labels: { kind: q.kind, status: 'retry_wait' }, value: q.retryWait },
      { labels: { kind: q.kind, status: 'running' }, value: q.running },
    ]),
  );
  out.gauge(
    'saas_durable_task_oldest_queued_seconds',
    'Age of the oldest queued task by kind.',
    queues
      .filter((q) => q.oldestQueuedSeconds !== null)
      .map((q) => ({ labels: { kind: q.kind }, value: q.oldestQueuedSeconds ?? 0 })),
  );
  out.gauge('saas_durable_task_kinds_omitted', 'Task kinds left out of the per-kind series by the series cap.', [
    { value: ranked.length - queues.length },
  ]);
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
