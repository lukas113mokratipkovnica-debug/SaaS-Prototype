import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';
import type { EvaluationResult, HealthComponent, HealthSignals, HealthThresholds, ReclaimResult } from './health.js';
import { DEFAULT_THRESHOLDS, evaluateWorker, reclaimSilentWorkers } from './health.js';
import { openIncident, resolveIncident } from './incidents.js';
import type { SweepResult } from './tasks.js';
import { MISSED_BEATS, sweep } from './tasks.js';

/**
 * Supervisory departments (F5, directive §D), as deterministic controllers over the database.
 * They observe and contain; they never execute business work and never grant permissions.
 *
 * - SLA Supervisor: sweep (lost heartbeats, deadlines), stuck and overdue tasks, queue age,
 *   incidents for breaches, resolved when the breach clears.
 * - Machine Load Supervisor: measured resource pressure per worker; a missing measurement is
 *   reported as unavailable, never as a good value.
 * - Health & Rehabilitation: worker signals from task outcomes, or from recovery probes while a
 *   worker is in therapy; evaluation with hysteresis, cooldown and a restart-storm budget.
 * - Resource Reclaimer: mark-and-sweep of silent workers after a grace period.
 * - Logistics Supervisor: queue congestion and fairness per workspace (counts only, no ids).
 * - Forecasting interface: capacity samples appended each tick for F6/F8.
 *
 * Everything runs as app_worker (platform level). Reports carry counts, kinds and zones only:
 * no workspace or tenant ids, no payloads, no personal data.
 */

export interface SignalOptions {
  /** Rolling window for task outcomes and probes. */
  windowSeconds: number;
  /** Latency budget for one task attempt (claim to finish). */
  latencyBudgetMs: number;
  /** Latency budget for one recovery probe. */
  probeBudgetMs?: number;
  /** A pressure reading older than this is unavailable. */
  pressureMaxAgeSeconds?: number;
}

export const DEFAULT_SIGNAL_OPTIONS: Required<SignalOptions> = {
  windowSeconds: 900,
  latencyBudgetMs: 30_000,
  probeBudgetMs: 1_000,
  pressureMaxAgeSeconds: 120,
};

interface OutcomeRow {
  samples: number;
  ok: number;
  p95: number | null;
}

/**
 * Health signals of one worker, measured from the database. A worker in therapy runs no tasks, so
 * its success and latency come from its recovery probes. Validation failures have no measurement
 * yet and are always reported unavailable.
 */
export async function collectWorkerSignals(
  pool: Pool,
  workerId: string,
  options: SignalOptions = DEFAULT_SIGNAL_OPTIONS,
): Promise<HealthSignals> {
  const o = { ...DEFAULT_SIGNAL_OPTIONS, ...options };
  return withContext(pool, {}, async (tx) => {
    const node = await tx.query<{ state: string; pressure: string | null }>(
      `SELECT state,
              CASE WHEN pressure_at > now() - make_interval(secs => $2) THEN resource_pressure END AS pressure
         FROM app.worker_nodes WHERE id = $1`,
      [workerId, o.pressureMaxAgeSeconds],
    );
    const row = node.rows[0];
    if (!row) throw new Error('unknown worker');
    const unavailable: HealthComponent[] = ['validation'];
    if (row.pressure === null) unavailable.push('pressure');

    const fromProbes = row.state === 'in_therapy';
    const outcome = fromProbes
      ? await probeOutcomes(tx, workerId, o.windowSeconds)
      : await taskOutcomes(tx, workerId, o);
    if (outcome.p95 === null) unavailable.push('latency');
    return {
      samples: outcome.samples,
      successRate: outcome.samples === 0 ? 0 : outcome.ok / outcome.samples,
      p95LatencyMs: outcome.p95 ?? 0,
      latencyBudgetMs: fromProbes ? o.probeBudgetMs : o.latencyBudgetMs,
      resourcePressure: row.pressure === null ? 0 : Number(row.pressure),
      validationFailureRate: 0,
      unavailable,
    };
  });
}

async function taskOutcomes(tx: Tx, workerId: string, o: Required<SignalOptions>): Promise<OutcomeRow> {
  const r = await tx.query<OutcomeRow>(
    `WITH finished AS (
       SELECT f.to_status,
              extract(epoch FROM f.at - (
                SELECT c.at FROM app.durable_task_transitions c
                 WHERE c.workspace_id = f.workspace_id AND c.task_id = f.task_id AND c.attempt = f.attempt
                   AND c.to_status = 'running' AND c.actor = f.actor
                 ORDER BY c.id DESC LIMIT 1)) * 1000 AS latency_ms
         FROM app.durable_task_transitions f
        WHERE f.actor = $1 AND f.from_status = 'running' AND f.at > now() - make_interval(secs => $2)
          AND f.to_status IN ('succeeded', 'retry_wait', 'failed', 'dead', 'unknown_outcome'))
     SELECT count(*)::integer AS samples,
            (count(*) FILTER (WHERE to_status = 'succeeded'))::integer AS ok,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE latency_ms IS NOT NULL) AS p95
       FROM finished`,
    [workerId, o.windowSeconds],
  );
  return normalize(r.rows[0]);
}

async function probeOutcomes(tx: Tx, workerId: string, windowSeconds: number): Promise<OutcomeRow> {
  const r = await tx.query<OutcomeRow>(
    `SELECT count(*)::integer AS samples, (count(*) FILTER (WHERE ok))::integer AS ok,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95
       FROM app.worker_probes WHERE worker_id = $1 AND at > now() - make_interval(secs => $2)`,
    [workerId, windowSeconds],
  );
  return normalize(r.rows[0]);
}

function normalize(row: OutcomeRow | undefined): OutcomeRow {
  return {
    samples: row?.samples ?? 0,
    ok: row?.ok ?? 0,
    p95: row?.p95 ?? null,
  };
}

/**
 * Record one recovery probe of a worker (Health & Rehabilitation). `ok` and `latencyMs` come from
 * the worker's own deterministic check, run after it reset its volatile state.
 */
export async function recordProbe(pool: Pool, workerId: string, ok: boolean, latencyMs: number): Promise<void> {
  await withContext(pool, {}, async (tx) => {
    await tx.query(`INSERT INTO app.worker_probes (worker_id, ok, latency_ms) VALUES ($1, $2, $3)`, [
      workerId,
      ok,
      Math.max(0, Math.round(latencyMs)),
    ]);
  });
}

// --- SLA and logistics report -------------------------------------------------------------------

export interface QueueStats {
  kind: string;
  queued: number;
  retryWait: number;
  running: number;
  oldestQueuedSeconds: number | null;
}

export interface SlaReport {
  queues: QueueStats[];
  /** Running tasks whose heartbeat is older than their lease window (the sweep revokes them). */
  stuck: number;
  /** Unfinished tasks past their deadline. */
  overdue: number;
  deadLetter: number;
  unknownOutcome: number;
  /** Logistics: workspaces with queued work, and the largest queue one workspace holds. */
  workspacesWaiting: number;
  maxQueuedPerWorkspace: number;
  workers: { zone: string; state: string; count: number; pressure: number | null }[];
  openIncidents: { severity: string; count: number }[];
}

export interface SlaReportOptions {
  /** Cancel the report's queries after this many milliseconds (scrapes); unset, they wait. */
  statementTimeoutMs?: number;
}

export async function slaReport(pool: Pool, options: SlaReportOptions = {}): Promise<SlaReport> {
  return withContext(pool, {}, async (tx) => {
    if (options.statementTimeoutMs !== undefined) {
      const ms = Math.max(1, Math.floor(options.statementTimeoutMs));
      await tx.query(`SELECT set_config('statement_timeout', $1, true)`, [String(ms)]);
    }
    const queues = await tx.query<{
      kind: string;
      queued: number;
      retry_wait: number;
      running: number;
      oldest: number | null;
    }>(
      `SELECT kind,
              (count(*) FILTER (WHERE status = 'queued'))::integer AS queued,
              (count(*) FILTER (WHERE status = 'retry_wait'))::integer AS retry_wait,
              (count(*) FILTER (WHERE status = 'running'))::integer AS running,
              extract(epoch FROM now() - min(created_at) FILTER (WHERE status = 'queued'))::double precision AS oldest
         FROM app.durable_tasks
        WHERE status IN ('queued', 'retry_wait') OR status = 'running'
        GROUP BY kind ORDER BY kind`,
    );
    const totals = await tx.query<{ stuck: number; overdue: number; dead: number; unknown: number }>(
      `SELECT (count(*) FILTER (WHERE status = 'running'
                 AND heartbeat_at < now() - make_interval(secs => heartbeat_seconds * ${String(MISSED_BEATS)})))::integer AS stuck,
              (count(*) FILTER (WHERE status IN ('queued', 'retry_wait', 'running') AND deadline_at < now()))::integer AS overdue,
              (count(*) FILTER (WHERE status = 'dead'))::integer AS dead,
              (count(*) FILTER (WHERE status = 'unknown_outcome'))::integer AS unknown
         FROM app.durable_tasks
        -- Only unfinished and attention rows: finished history is never scanned. Each arm matches
        -- a partial index (due, running, attention), so the cost follows the open work.
        WHERE status IN ('queued', 'retry_wait') OR status = 'running' OR status IN ('dead', 'unknown_outcome')`,
    );
    const fairness = await tx.query<{ workspaces: number; max_queued: number | null }>(
      `SELECT count(*)::integer AS workspaces, max(n)::integer AS max_queued
         FROM (SELECT workspace_id, count(*) AS n FROM app.durable_tasks
                WHERE status IN ('queued', 'retry_wait') GROUP BY workspace_id) q`,
    );
    const workers = await tx.query<{ zone: string; state: string; count: number; pressure: number | null }>(
      `SELECT zone, state, count(*)::integer AS count,
              round(avg(resource_pressure) FILTER (WHERE pressure_at > now() - interval '2 minutes'), 3)::double precision AS pressure
         FROM app.worker_nodes GROUP BY zone, state ORDER BY zone, state`,
    );
    const incidents = await tx.query<{ severity: string; count: number }>(
      `SELECT severity, count(*)::integer AS count FROM app.incidents WHERE status = 'open' GROUP BY severity ORDER BY severity`,
    );
    const t = totals.rows[0];
    return {
      queues: queues.rows.map((q) => ({
        kind: q.kind,
        queued: q.queued,
        retryWait: q.retry_wait,
        running: q.running,
        oldestQueuedSeconds: q.oldest === null ? null : Math.round(q.oldest * 10) / 10,
      })),
      stuck: t?.stuck ?? 0,
      overdue: t?.overdue ?? 0,
      deadLetter: t?.dead ?? 0,
      unknownOutcome: t?.unknown ?? 0,
      workspacesWaiting: fairness.rows[0]?.workspaces ?? 0,
      maxQueuedPerWorkspace: fairness.rows[0]?.max_queued ?? 0,
      workers: workers.rows,
      openIncidents: incidents.rows,
    };
  });
}

// --- One supervisor tick ------------------------------------------------------------------------

export interface SupervisorOptions {
  /** Silent workers are marked after this many seconds and declared dead on a later tick. */
  graceSeconds: number;
  /** Queue age above which an SLA incident opens for that task kind. */
  queueAgeAlertSeconds: number;
  thresholds?: HealthThresholds;
  signals?: SignalOptions;
}

export const DEFAULT_SUPERVISOR_OPTIONS: SupervisorOptions = {
  graceSeconds: 60,
  queueAgeAlertSeconds: 600,
};

export interface SupervisorTick {
  sweep: SweepResult;
  reclaim: ReclaimResult;
  evaluations: { workerId: string; result: EvaluationResult }[];
  sla: SlaReport;
  incidentsOpened: number;
  incidentsResolved: number;
}

/**
 * One deterministic supervisor tick: sweep, reclaim, evaluate every live worker from measured
 * signals, open or resolve SLA incidents, and append capacity samples. Idempotent: running two
 * ticks at once is safe (the sweep and the reclaimer use SKIP LOCKED, evaluation locks the node).
 */
export async function superviseOnce(
  pool: Pool,
  options: SupervisorOptions = DEFAULT_SUPERVISOR_OPTIONS,
): Promise<SupervisorTick> {
  const swept = await sweep(pool);
  const reclaim = await reclaimSilentWorkers(pool, { graceSeconds: options.graceSeconds });

  const live = await withContext(pool, {}, async (tx) =>
    tx.query<{ id: string }>(
      `SELECT id FROM app.worker_nodes WHERE state IN ('healthy', 'degraded', 'in_therapy') ORDER BY id`,
    ),
  );
  const evaluations: SupervisorTick['evaluations'] = [];
  for (const { id } of live.rows) {
    const signals = await collectWorkerSignals(pool, id, options.signals);
    evaluations.push({
      workerId: id,
      result: await evaluateWorker(pool, id, signals, options.thresholds ?? DEFAULT_THRESHOLDS),
    });
  }

  const sla = await slaReport(pool);
  let opened = 0;
  let resolved = 0;
  await withContext(pool, {}, async (tx) => {
    const late = new Set<string>();
    for (const q of sla.queues) {
      if (q.oldestQueuedSeconds === null || q.oldestQueuedSeconds <= options.queueAgeAlertSeconds) continue;
      late.add(q.kind);
      const r = await openIncident(tx, {
        source: 'supervisor',
        dedupKey: `supervisor:queue_age:${q.kind}`,
        severity: 'warning',
        title: `Queue for ${q.kind} is older than ${String(options.queueAgeAlertSeconds)} s`,
        labels: { kind: q.kind, check: 'queue_age' },
      });
      if (r.created) opened += 1;
    }
    const open = await tx.query<{ dedup_key: string }>(
      `SELECT dedup_key FROM app.incidents WHERE status = 'open' AND dedup_key LIKE 'supervisor:queue_age:%'`,
    );
    for (const { dedup_key } of open.rows) {
      if (!late.has(dedup_key.slice('supervisor:queue_age:'.length)) && (await resolveIncident(tx, dedup_key))) {
        resolved += 1;
      }
    }
    await recordCapacity(tx, sla);
  });
  return { sweep: swept, reclaim, evaluations, sla, incidentsOpened: opened, incidentsResolved: resolved };
}

/** Forecasting interface: append this tick's capacity numbers as a time series. */
async function recordCapacity(tx: Tx, sla: SlaReport): Promise<void> {
  const rows: [string, string, number | null, 'count' | 'seconds' | 'ratio'][] = [];
  for (const q of sla.queues) {
    rows.push(['queued_tasks', `kind:${q.kind}`, q.queued + q.retryWait, 'count']);
    rows.push(['running_tasks', `kind:${q.kind}`, q.running, 'count']);
    rows.push(['oldest_queued_age', `kind:${q.kind}`, q.oldestQueuedSeconds, 'seconds']);
  }
  const zones = new Map<string, { live: number; pressure: number | null }>();
  for (const w of sla.workers) {
    const z = zones.get(w.zone) ?? { live: 0, pressure: null };
    if (w.state === 'healthy' || w.state === 'degraded') z.live += w.count;
    if (w.pressure !== null) z.pressure = Math.max(z.pressure ?? 0, w.pressure);
    zones.set(w.zone, z);
  }
  for (const [zone, z] of zones) {
    rows.push(['live_workers', `zone:${zone}`, z.live, 'count']);
    rows.push(['resource_pressure', `zone:${zone}`, z.pressure, 'ratio']);
  }
  rows.push(['dead_letter_tasks', 'platform', sla.deadLetter, 'count']);
  rows.push(['unknown_outcome_tasks', 'platform', sla.unknownOutcome, 'count']);
  // GPU and token metrics have no measurement source in this environment yet.
  rows.push(['gpu_utilization', 'platform', null, 'ratio']);
  for (const [metric, scope, value, unit] of rows) {
    await tx.query(
      `INSERT INTO app.capacity_samples (metric, scope, value, unit, measured) VALUES ($1, $2, $3, $4, $5)`,
      [metric, scope, value, unit, value !== null],
    );
  }
}

/** Current health state of a worker, or null when it is not registered. */
export async function workerState(pool: Pool, workerId: string): Promise<string | null> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{ state: string }>(`SELECT state FROM app.worker_nodes WHERE id = $1`, [workerId]);
    return r.rows[0]?.state ?? null;
  });
}
