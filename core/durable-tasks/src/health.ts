import type { Pool, Tx } from '@saas/db';
import { withContext } from '@saas/db';
import { openIncident } from './incidents.js';
import type { HealthState } from './policy.js';
import { decideHealthTransition } from './policy.js';
import { revokeWorkerLeases } from './tasks.js';

/**
 * Worker health and supervision (F5-03): healthy → degraded → in_therapy → healthy, quarantine
 * with independent release, and a mark-and-sweep reclaimer for silent workers.
 * detect → classify → contain → recover → validate → reintegrate or retire (spec §15).
 *
 * - Unknown health is never healthy: a new worker starts in therapy (probation) and must show a
 *   sustained good signal before it may claim.
 * - Hysteresis: a move needs `requiredStreak` consecutive evaluations; automatic recovery also
 *   waits for the cooldown.
 * - Containment: entering in_therapy, quarantined or dead revokes the worker's leases (fencing
 *   token + 1), so its in-flight writes are rejected.
 * - Restart-storm protection: more than `maxRecoveries` recoveries in the window retires the worker.
 * - The reclaimer never acts on one missed heartbeat: it marks first and declares death on a
 *   later sweep, after the grace period.
 */

export interface HealthSignals {
  /** Attempts observed in the rolling window. Below `minSamples` the score is unknown. */
  samples: number;
  successRate: number;
  p95LatencyMs: number;
  latencyBudgetMs: number;
  /** 0 = idle, 1 = saturated (CPU, memory, pool). */
  resourcePressure: number;
  validationFailureRate: number;
  /**
   * Components that could not be measured. They are left out of the score and its weights are
   * spread over the measured ones; a missing metric never counts as a good one.
   */
  unavailable?: readonly HealthComponent[];
}

export type HealthComponent = 'success' | 'latency' | 'pressure' | 'validation';

export interface HealthThresholds {
  minSamples: number;
  degradeBelow: number;
  therapyBelow: number;
  recoverAt: number;
  requiredStreak: number;
  cooldownSeconds: number;
  maxRecoveries: number;
  recoveryWindowSeconds: number;
}

export const DEFAULT_THRESHOLDS: HealthThresholds = {
  minSamples: 20,
  degradeBelow: 0.7,
  therapyBelow: 0.4,
  recoverAt: 0.85,
  requiredStreak: 3,
  cooldownSeconds: 300,
  maxRecoveries: 3,
  recoveryWindowSeconds: 3600,
};

const clamp = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** Health score in [0, 1] from normalized signals, or null (unknown) below the minimum sample. */
export function healthScore(s: HealthSignals, minSamples = DEFAULT_THRESHOLDS.minSamples): number | null {
  if (s.samples < minSamples) return null;
  const latency = s.p95LatencyMs <= s.latencyBudgetMs ? 1 : clamp(s.latencyBudgetMs / s.p95LatencyMs);
  const parts: [HealthComponent, number, number][] = [
    ['success', 0.4, clamp(s.successRate)],
    ['latency', 0.2, latency],
    ['pressure', 0.2, 1 - clamp(s.resourcePressure)],
    ['validation', 0.2, 1 - clamp(s.validationFailureRate)],
  ];
  const missing = new Set(s.unavailable ?? []);
  // Success is the one signal the score cannot do without.
  if (missing.has('success')) return null;
  const measured = parts.filter(([name]) => !missing.has(name));
  const weight = measured.reduce((sum, [, w]) => sum + w, 0);
  const score = measured.reduce((sum, [, w, v]) => sum + w * v, 0) / weight;
  return Math.round(score * 1000) / 1000;
}

const SUPERVISOR = 'supervisor';

interface NodeRow {
  id: string;
  state: HealthState;
  low_streak: number;
  high_streak: number;
  in_cooldown: boolean;
  quarantined_by: string | null;
  recoveries_in_window: number;
  window_open: boolean;
}

async function lockNode(tx: Tx, workerId: string): Promise<NodeRow | null> {
  const r = await tx.query<NodeRow>(
    `SELECT id, state, low_streak, high_streak, quarantined_by, recoveries_in_window,
            coalesce(cooldown_until > now(), false) AS in_cooldown,
            coalesce(recovery_window_start > now() - make_interval(secs => $2), false) AS window_open
       FROM app.worker_nodes WHERE id = $1 FOR UPDATE`,
    [workerId, DEFAULT_THRESHOLDS.recoveryWindowSeconds],
  );
  return r.rows[0] ?? null;
}

async function applyTransition(
  tx: Tx,
  node: NodeRow,
  to: HealthState,
  actor: string,
  reason: string,
  score: number | null,
  thresholds: HealthThresholds,
): Promise<void> {
  await tx.query(
    `UPDATE app.worker_nodes
        SET state = $2, state_changed_at = now(), low_streak = 0, high_streak = 0, reason = left($3, 200),
            quarantined_by = CASE WHEN $2 = 'quarantined' THEN $4 ELSE NULL END,
            cooldown_until = CASE WHEN $2 IN ('degraded', 'in_therapy') THEN now() + make_interval(secs => $5)
                                  ELSE cooldown_until END
      WHERE id = $1`,
    [node.id, to, reason, actor, thresholds.cooldownSeconds],
  );
  await tx.query(
    `INSERT INTO app.worker_health_transitions (worker_id, from_state, to_state, actor, reason, health_score)
     VALUES ($1, $2, $3, $4, left($5, 200), $6)`,
    [node.id, node.state, to, actor, reason, score],
  );
  if (to === 'in_therapy' || to === 'quarantined' || to === 'dead') {
    await revokeWorkerLeases(tx, node.id, actor, `worker ${to}`);
  }
  if (to === 'quarantined' || to === 'dead') {
    await openIncident(tx, {
      dedupKey: `supervisor:${node.id}:${to}`,
      source: 'supervisor',
      severity: to === 'quarantined' ? 'critical' : 'warning',
      title: `Worker ${node.id} ${to}: ${reason}`,
      labels: { worker: node.id, state: to },
    });
  }
}

export class HealthTransitionDeniedError extends Error {
  constructor(readonly reasons: string[]) {
    super(`health transition denied: ${reasons.join('; ')}`);
    this.name = 'HealthTransitionDeniedError';
  }
}

/** Register a worker (probation) or record that it is alive. A dead worker stays dead. */
export async function registerWorker(pool: Pool, workerId: string, zone: string): Promise<HealthState> {
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query<{ state: HealthState }>(
      `INSERT INTO app.worker_nodes (id, zone, reason) VALUES ($1, $2, 'probation')
       ON CONFLICT (id) DO UPDATE SET heartbeat_at = now(), missed_sweeps = 0
         WHERE app.worker_nodes.state <> 'dead'
       RETURNING state`,
      [workerId, zone],
    );
    if (r.rows[0]) {
      if (r.rows[0].state === 'in_therapy') {
        const created = await tx.query(`SELECT 1 FROM app.worker_health_transitions WHERE worker_id = $1 LIMIT 1`, [
          workerId,
        ]);
        if (created.rowCount === 0) {
          await tx.query(
            `INSERT INTO app.worker_health_transitions (worker_id, from_state, to_state, actor, reason)
             VALUES ($1, 'in_therapy', 'in_therapy', $2, 'registered: probation')`,
            [workerId, SUPERVISOR],
          );
        }
      }
      return r.rows[0].state;
    }
    return 'dead';
  });
}

/**
 * Worker liveness ping, with the worker's measured resource pressure in [0, 1] when it has one.
 * False when the worker is dead (it must stop and re-register under a new id).
 */
export async function workerHeartbeat(pool: Pool, workerId: string, resourcePressure?: number): Promise<boolean> {
  const pressure =
    resourcePressure === undefined || !Number.isFinite(resourcePressure)
      ? null
      : Math.round(Math.min(1, Math.max(0, resourcePressure)) * 1000) / 1000;
  return withContext(pool, {}, async (tx) => {
    const r = await tx.query(
      `UPDATE app.worker_nodes
          SET heartbeat_at = now(), missed_sweeps = 0,
              resource_pressure = coalesce($2, resource_pressure),
              pressure_at = CASE WHEN $2::numeric IS NULL THEN pressure_at ELSE now() END
        WHERE id = $1 AND state <> 'dead'`,
      [workerId, pressure],
    );
    return r.rowCount === 1;
  });
}

export interface EvaluationResult {
  score: number | null;
  from: HealthState;
  to: HealthState;
  changed: boolean;
  reasons: string[];
}

/** Supervisor evaluation of one worker from its signals. */
export async function evaluateWorker(
  pool: Pool,
  workerId: string,
  signals: HealthSignals,
  thresholds: HealthThresholds = DEFAULT_THRESHOLDS,
): Promise<EvaluationResult> {
  return withContext(pool, {}, async (tx) => {
    const node = await lockNode(tx, workerId);
    if (!node) throw new Error('unknown worker');
    const score = healthScore(signals, thresholds.minSamples);
    const unchanged = (reasons: string[]): EvaluationResult => ({
      score,
      from: node.state,
      to: node.state,
      changed: false,
      reasons,
    });
    if (node.state === 'quarantined' || node.state === 'dead') {
      await tx.query(`UPDATE app.worker_nodes SET health_score = $2 WHERE id = $1`, [workerId, score]);
      return unchanged([`${node.state}: no automatic transition`]);
    }
    if (score === null) return unchanged(['not enough samples: health unknown']);

    const low = score < thresholds.degradeBelow;
    const high = score >= thresholds.recoverAt;
    const lowStreak = low ? node.low_streak + 1 : 0;
    const highStreak = high ? node.high_streak + 1 : 0;
    await tx.query(`UPDATE app.worker_nodes SET health_score = $2, low_streak = $3, high_streak = $4 WHERE id = $1`, [
      workerId,
      score,
      lowStreak,
      highStreak,
    ]);

    let to: HealthState = node.state;
    let streak = 0;
    if (score < thresholds.therapyBelow && node.state !== 'in_therapy') {
      to = 'in_therapy';
      streak = lowStreak;
    } else if (low && node.state === 'healthy') {
      to = 'degraded';
      streak = lowStreak;
    } else if (high && (node.state === 'degraded' || node.state === 'in_therapy')) {
      to = 'healthy';
      streak = highStreak;
    }
    if (to === node.state) return unchanged([]);

    const decision = decideHealthTransition({
      from: node.state,
      to,
      actor: SUPERVISOR,
      inCooldown: node.in_cooldown,
      streak,
      requiredStreak: thresholds.requiredStreak,
    });
    if (!decision.allowed) return unchanged(decision.reasons);

    // Restart-storm protection: count recoveries out of therapy in the window.
    if (node.state === 'in_therapy' && to === 'healthy') {
      const recoveries = node.window_open ? node.recoveries_in_window + 1 : 1;
      await tx.query(
        `UPDATE app.worker_nodes SET recoveries_in_window = $2,
                recovery_window_start = CASE WHEN $3 THEN recovery_window_start ELSE now() END
          WHERE id = $1`,
        [workerId, recoveries, node.window_open],
      );
      if (recoveries > thresholds.maxRecoveries) {
        await applyTransition(
          tx,
          node,
          'dead',
          SUPERVISOR,
          'recovery budget exhausted (restart storm)',
          score,
          thresholds,
        );
        return { score, from: node.state, to: 'dead', changed: true, reasons: ['recovery budget exhausted'] };
      }
    }
    await applyTransition(tx, node, to, SUPERVISOR, `health score ${String(score)}`, score, thresholds);
    return { score, from: node.state, to, changed: true, reasons: [] };
  });
}

/** Quarantine a worker (security incident). Revokes its leases and opens a critical incident. */
export async function quarantineWorker(pool: Pool, workerId: string, actor: string, reason: string): Promise<void> {
  await withContext(pool, {}, async (tx) => {
    const node = await lockNode(tx, workerId);
    if (!node) throw new Error('unknown worker');
    const decision = decideHealthTransition({
      from: node.state,
      to: 'quarantined',
      actor,
      inCooldown: node.in_cooldown,
      streak: 0,
      requiredStreak: 0,
    });
    if (!decision.allowed) throw new HealthTransitionDeniedError(decision.reasons);
    await applyTransition(tx, node, 'quarantined', actor, reason, null, DEFAULT_THRESHOLDS);
  });
}

/**
 * Release a quarantined worker into therapy (probation) after an independent security review: the
 * reviewer must not be the supervisor or the actor that quarantined it.
 */
export async function releaseQuarantine(pool: Pool, workerId: string, reviewer: string, reason: string): Promise<void> {
  await withContext(pool, {}, async (tx) => {
    const node = await lockNode(tx, workerId);
    if (!node) throw new Error('unknown worker');
    const decision = decideHealthTransition({
      from: node.state,
      to: 'in_therapy',
      actor: reviewer,
      quarantinedBy: node.quarantined_by,
      inCooldown: node.in_cooldown,
      streak: 0,
      requiredStreak: 0,
    });
    if (!decision.allowed) throw new HealthTransitionDeniedError(decision.reasons);
    await applyTransition(tx, node, 'in_therapy', reviewer, `quarantine released: ${reason}`, null, DEFAULT_THRESHOLDS);
  });
}

export interface ReclaimResult {
  marked: number;
  dead: number;
}

/**
 * Mark-and-sweep reclaimer. A worker silent for longer than `graceSeconds` is marked on one sweep
 * and declared dead on a later one (`sweepsToDeath`); a heartbeat in between clears the mark.
 * Declaring death revokes its leases idempotently and opens an incident.
 */
export async function reclaimSilentWorkers(
  pool: Pool,
  options: { graceSeconds: number; sweepsToDeath?: number },
): Promise<ReclaimResult> {
  const sweepsToDeath = options.sweepsToDeath ?? 2;
  return withContext(pool, {}, async (tx) => {
    const silent = await tx.query<NodeRow & { missed_sweeps: number }>(
      `SELECT id, state, low_streak, high_streak, quarantined_by, recoveries_in_window, missed_sweeps,
              false AS in_cooldown, false AS window_open
         FROM app.worker_nodes
        WHERE state <> 'dead' AND heartbeat_at < now() - make_interval(secs => $1)
        ORDER BY id FOR UPDATE SKIP LOCKED`,
      [options.graceSeconds],
    );
    const result: ReclaimResult = { marked: 0, dead: 0 };
    for (const node of silent.rows) {
      const missed = node.missed_sweeps + 1;
      if (missed >= sweepsToDeath) {
        await applyTransition(
          tx,
          node,
          'dead',
          SUPERVISOR,
          `no heartbeat for ${String(missed)} sweeps`,
          null,
          DEFAULT_THRESHOLDS,
        );
        result.dead += 1;
      } else {
        await tx.query(`UPDATE app.worker_nodes SET missed_sweeps = $2 WHERE id = $1`, [node.id, missed]);
        result.marked += 1;
      }
    }
    return result;
  });
}
