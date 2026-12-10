import { randomUUID } from 'node:crypto';
import { recordAudit } from '@saas/audit';
import type { WorkspaceActor } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import type { BacktestResult, ForecasterSpec } from '@saas/learning-forecasting';
import {
  backtest,
  BacktestConfigSchema,
  canBacktest,
  firstOrigin,
  ForecasterSpecSchema,
  SeriesSchema,
  specRef,
} from '@saas/learning-forecasting';
import { conflict, forbidden, hasModulePermission, notFound, validation } from '@saas/module-kernel';
import type { WorkspaceAccess } from '@saas/tenancy';
import { withWorkspace } from '@saas/tenancy';
import { z } from 'zod';
import type { GateReason } from './gate.js';
import { casesDigest, decidePromotion } from './gate.js';

/**
 * Evaluation registry (F6). Staff who configure operations freeze a suite (a series snapshot and
 * a backtest config), ask the server to evaluate a candidate forecaster against the active one on
 * that suite, and approve or roll back a promotion. The server computes every metric itself: no
 * caller, model or client ever submits a score. Everything is scoped to the caller's workspace by
 * `withWorkspace` (membership check, then RLS); the explicit `workspace_id` predicates are a second
 * guard, not the only one.
 */

/** The subject in use when nothing was promoted yet. */
export const DEFAULT_FORECASTER: ForecasterSpec = { kind: 'naive' };

const SuiteKey = z.string().regex(/^[a-z][a-z0-9_.-]{0,62}$/, 'suite key: lowercase letters, digits, _ . -');

const SuiteInput = z
  .object({
    suiteKey: SuiteKey,
    series: SeriesSchema,
    horizon: BacktestConfigSchema.shape.horizon,
    folds: BacktestConfigSchema.shape.folds,
    minImprovementBp: z.number().int().min(1).max(10_000).default(500),
    maxGuardRegressionBp: z.number().int().min(0).max(10_000).default(1_000),
  })
  .strict();
export type ForecastSuiteInput = z.input<typeof SuiteInput>;

/** What a forecast suite freezes. The digest is taken over exactly this object. */
const ForecastCases = z
  .object({ kind: z.literal('forecast_backtest'), series: SeriesSchema, horizon: z.number(), folds: z.number() })
  .strict();
type ForecastCases = z.infer<typeof ForecastCases>;

function requireCurator(actor: WorkspaceActor): asserts actor is Extract<WorkspaceActor, { kind: 'member' }> {
  if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
    throw forbidden('permission_denied', 'only staff who configure operations manage evaluations');
  }
}

/** Serialize changes to one suite key in one workspace (suite versions and the active subject). */
async function lockSuiteKey(tx: Tx, workspaceId: string, suiteKey: string): Promise<void> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`eval:${workspaceId}:${suiteKey}`]);
}

function parseSpec(value: unknown): ForecasterSpec {
  const parsed = ForecasterSpecSchema.safeParse(value);
  if (!parsed.success) throw new Error('stored forecaster spec is invalid');
  return parsed.data;
}

export interface FrozenSuite {
  suiteId: string;
  suiteKey: string;
  version: number;
  casesSha256: string;
  points: number;
}

export async function createForecastSuite(
  pool: Pool,
  access: WorkspaceAccess,
  raw: ForecastSuiteInput,
): Promise<FrozenSuite> {
  const parsed = SuiteInput.safeParse(raw);
  if (!parsed.success) throw validation('invalid_suite', parsed.error.issues[0]?.message ?? 'invalid suite');
  const input = parsed.data;
  const config = { horizon: input.horizon, folds: input.folds };
  if (firstOrigin(input.series.length, config) < 1) {
    throw validation('series_too_short', 'the series must be longer than folds × horizon');
  }
  const cases: ForecastCases = {
    kind: 'forecast_backtest',
    series: input.series,
    horizon: input.horizon,
    folds: input.folds,
  };
  const casesSha256 = casesDigest(cases);
  const points = input.horizon * input.folds;
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    await lockSuiteKey(tx, actor.workspaceId, input.suiteKey);
    const next = await tx.query<{ version: number }>(
      `SELECT coalesce(max(version), 0) + 1 AS version FROM app.eval_suites WHERE workspace_id = $1 AND suite_key = $2`,
      [actor.workspaceId, input.suiteKey],
    );
    const version = next.rows[0]?.version ?? 1;
    const suiteId = randomUUID();
    await tx.query(
      `INSERT INTO app.eval_suites (tenant_id, workspace_id, id, suite_key, version, subject_kind, primary_metric,
         guard_metric, min_points, min_improvement_bp, max_guard_regression_bp, cases, cases_sha256, created_by)
       VALUES ($1, $2, $3, $4, $5, 'forecaster', 'mae', 'rmse', $6, $7, $8, $9, $10, $11)`,
      [
        actor.tenantId,
        actor.workspaceId,
        suiteId,
        input.suiteKey,
        version,
        points,
        input.minImprovementBp,
        input.maxGuardRegressionBp,
        JSON.stringify(cases),
        casesSha256,
        actor.userId,
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.suite_frozen',
      outcome: 'success',
      targetType: 'eval_suite',
      targetId: suiteId,
      correlationId: access.correlationId,
      metadata: { suiteKey: input.suiteKey, version, points },
    });
    return { suiteId, suiteKey: input.suiteKey, version, casesSha256, points };
  });
}

interface SuiteRow {
  id: string;
  suite_key: string;
  version: number;
  min_points: number;
  min_improvement_bp: number;
  max_guard_regression_bp: number;
  cases: unknown;
  cases_sha256: string;
}

/** Load a suite and check that its stored cases still match the digest they were frozen with. */
async function loadSuite(tx: Tx, workspaceId: string, suiteId: string): Promise<SuiteRow & { parsed: ForecastCases }> {
  const { rows } = await tx.query<SuiteRow>(
    `SELECT id, suite_key, version, min_points, min_improvement_bp, max_guard_regression_bp, cases, cases_sha256
       FROM app.eval_suites WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, suiteId],
  );
  const row = rows[0];
  if (!row) throw notFound('suite');
  const parsed = ForecastCases.safeParse(row.cases);
  if (!parsed.success || casesDigest(parsed.data) !== row.cases_sha256) {
    throw conflict('suite_integrity', 'the stored suite no longer matches its digest');
  }
  return { ...row, parsed: parsed.data };
}

interface ActiveRow {
  subject: unknown;
  subject_ref: string;
  previous_subject: unknown;
  previous_ref: string | null;
  version: number;
}

async function loadActive(tx: Tx, workspaceId: string, suiteKey: string): Promise<ActiveRow | null> {
  const { rows } = await tx.query<ActiveRow>(
    `SELECT subject, subject_ref, previous_subject, previous_ref, version
       FROM app.eval_active WHERE workspace_id = $1 AND suite_key = $2`,
    [workspaceId, suiteKey],
  );
  return rows[0] ?? null;
}

async function insertRun(
  tx: Tx,
  actor: Extract<WorkspaceActor, { kind: 'member' }>,
  suite: SuiteRow,
  spec: ForecasterSpec,
  result: BacktestResult,
): Promise<string> {
  const id = randomUUID();
  await tx.query(
    `INSERT INTO app.eval_runs (tenant_id, workspace_id, id, suite_id, cases_sha256, subject_ref, subject, points,
       primary_value, guard_value, metrics)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      actor.tenantId,
      actor.workspaceId,
      id,
      suite.id,
      suite.cases_sha256,
      specRef(spec),
      JSON.stringify(spec),
      result.points,
      result.mae,
      result.rmse,
      JSON.stringify({ mae: result.mae, rmse: result.rmse, bias: result.bias }),
    ],
  );
  return id;
}

export interface MeasuredSubject {
  ref: string;
  runId: string;
  mae: number;
  rmse: number;
  bias: number;
}

export interface EvaluationDecision {
  decisionId: string;
  suiteId: string;
  eligible: boolean;
  reasons: GateReason[];
  improvementBp: number | null;
  baseline: MeasuredSubject;
  candidate: MeasuredSubject;
}

/**
 * Backtest the active subject (the baseline) and a candidate on the same frozen suite, store both
 * runs and the gate decision. Nothing changes what is in use; that needs `approvePromotion`.
 */
export async function evaluateForecaster(
  pool: Pool,
  access: WorkspaceAccess,
  input: { suiteId: string; candidate: unknown },
): Promise<EvaluationDecision> {
  const candidateParsed = ForecasterSpecSchema.safeParse(input.candidate);
  if (!candidateParsed.success) throw validation('invalid_candidate', 'unknown or invalid forecaster');
  const candidate = candidateParsed.data;
  if (!z.uuid().safeParse(input.suiteId).success) throw notFound('suite');
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    const suite = await loadSuite(tx, actor.workspaceId, input.suiteId);
    const active = await loadActive(tx, actor.workspaceId, suite.suite_key);
    const baseline = active ? parseSpec(active.subject) : DEFAULT_FORECASTER;
    const config = { horizon: suite.parsed.horizon, folds: suite.parsed.folds };
    for (const spec of [baseline, candidate]) {
      if (!canBacktest(spec, suite.parsed.series.length, config)) {
        throw validation('series_too_short', `the suite series is too short for ${specRef(spec)}`);
      }
    }
    const baselineResult = backtest(baseline, suite.parsed.series, config);
    const candidateResult = backtest(candidate, suite.parsed.series, config);
    const baselineRunId = await insertRun(tx, actor, suite, baseline, baselineResult);
    const candidateRunId = await insertRun(tx, actor, suite, candidate, candidateResult);
    const gate = decidePromotion(
      {
        casesSha256: suite.cases_sha256,
        minPoints: suite.min_points,
        minImprovementBp: suite.min_improvement_bp,
        maxGuardRegressionBp: suite.max_guard_regression_bp,
      },
      {
        subjectRef: specRef(baseline),
        casesSha256: suite.cases_sha256,
        points: baselineResult.points,
        primary: baselineResult.mae,
        guard: baselineResult.rmse,
      },
      {
        subjectRef: specRef(candidate),
        casesSha256: suite.cases_sha256,
        points: candidateResult.points,
        primary: candidateResult.mae,
        guard: candidateResult.rmse,
      },
    );
    const decisionId = randomUUID();
    await tx.query(
      `INSERT INTO app.eval_decisions (tenant_id, workspace_id, id, suite_id, baseline_run_id, candidate_run_id,
         baseline_ref, candidate_ref, eligible, reasons, improvement_bp, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        actor.tenantId,
        actor.workspaceId,
        decisionId,
        suite.id,
        baselineRunId,
        candidateRunId,
        specRef(baseline),
        specRef(candidate),
        gate.eligible,
        gate.reasons,
        gate.improvementBp,
        actor.userId,
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.evaluation_decided',
      outcome: 'success',
      targetType: 'eval_decision',
      targetId: decisionId,
      correlationId: access.correlationId,
      metadata: {
        suiteKey: suite.suite_key,
        baseline: specRef(baseline),
        candidate: specRef(candidate),
        eligible: gate.eligible,
        reasons: gate.reasons.join(','),
        improvementBp: gate.improvementBp,
      },
    });
    const measured = (ref: string, runId: string, r: BacktestResult): MeasuredSubject => ({
      ref,
      runId,
      mae: r.mae,
      rmse: r.rmse,
      bias: r.bias,
    });
    return {
      decisionId,
      suiteId: suite.id,
      eligible: gate.eligible,
      reasons: gate.reasons,
      improvementBp: gate.improvementBp,
      baseline: measured(specRef(baseline), baselineRunId, baselineResult),
      candidate: measured(specRef(candidate), candidateRunId, candidateResult),
    };
  });
}

export interface ActiveForecaster {
  suiteKey: string;
  spec: ForecasterSpec;
  ref: string;
  /** 0 while the default baseline is in use. */
  version: number;
}

/**
 * A human applies an eligible decision. It must be on the newest suite version of its key and
 * measured against the subject that is in use now; otherwise the evaluation is stale.
 */
export async function approvePromotion(
  pool: Pool,
  access: WorkspaceAccess,
  input: { decisionId: string },
): Promise<ActiveForecaster> {
  if (!z.uuid().safeParse(input.decisionId).success) throw notFound('decision');
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    const found = await tx.query<{
      suite_key: string;
      version: number;
      eligible: boolean;
      baseline_ref: string;
      subject: unknown;
    }>(
      `SELECT s.suite_key, s.version, d.eligible, d.baseline_ref, r.subject
         FROM app.eval_decisions d
         JOIN app.eval_suites s ON s.workspace_id = d.workspace_id AND s.id = d.suite_id
         JOIN app.eval_runs r ON r.workspace_id = d.workspace_id AND r.id = d.candidate_run_id
        WHERE d.workspace_id = $1 AND d.id = $2`,
      [actor.workspaceId, input.decisionId],
    );
    const decision = found.rows[0];
    if (!decision) throw notFound('decision');
    if (!decision.eligible) throw conflict('decision_not_eligible', 'the candidate did not pass the promotion gate');
    await lockSuiteKey(tx, actor.workspaceId, decision.suite_key);
    const applied = await tx.query(`SELECT 1 FROM app.eval_promotions WHERE workspace_id = $1 AND decision_id = $2`, [
      actor.workspaceId,
      input.decisionId,
    ]);
    if (applied.rowCount !== 0) throw conflict('decision_already_applied', 'this decision was already applied');
    const latest = await tx.query<{ version: number }>(
      `SELECT max(version) AS version FROM app.eval_suites WHERE workspace_id = $1 AND suite_key = $2`,
      [actor.workspaceId, decision.suite_key],
    );
    if ((latest.rows[0]?.version ?? 0) !== decision.version) {
      throw conflict('suite_outdated', 'a newer suite version exists; evaluate again on it');
    }
    const active = await loadActive(tx, actor.workspaceId, decision.suite_key);
    const current = active ? parseSpec(active.subject) : DEFAULT_FORECASTER;
    if (specRef(current) !== decision.baseline_ref) {
      throw conflict('baseline_changed', 'the subject in use changed since this evaluation; evaluate again');
    }
    const next = parseSpec(decision.subject);
    let version: number;
    if (active) {
      const updated = await tx.query<{ version: number }>(
        `UPDATE app.eval_active
            SET subject = $3, subject_ref = $4, decision_id = $5, previous_subject = subject,
                previous_ref = subject_ref, version = version + 1, updated_by = $6, updated_at = clock_timestamp()
          WHERE workspace_id = $1 AND suite_key = $2
          RETURNING version`,
        [actor.workspaceId, decision.suite_key, JSON.stringify(next), specRef(next), input.decisionId, actor.userId],
      );
      version = updated.rows[0]?.version ?? 0;
    } else {
      await tx.query(
        `INSERT INTO app.eval_active (tenant_id, workspace_id, suite_key, subject, subject_ref, decision_id,
           previous_subject, previous_ref, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          actor.tenantId,
          actor.workspaceId,
          decision.suite_key,
          JSON.stringify(next),
          specRef(next),
          input.decisionId,
          JSON.stringify(DEFAULT_FORECASTER),
          specRef(DEFAULT_FORECASTER),
          actor.userId,
        ],
      );
      version = 1;
    }
    await tx.query(
      `INSERT INTO app.eval_promotions (tenant_id, workspace_id, id, suite_key, action, decision_id, from_ref, to_ref, actor_id)
       VALUES ($1, $2, $3, $4, 'promote', $5, $6, $7, $8)`,
      [
        actor.tenantId,
        actor.workspaceId,
        randomUUID(),
        decision.suite_key,
        input.decisionId,
        specRef(current),
        specRef(next),
        actor.userId,
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.subject_promoted',
      outcome: 'success',
      targetType: 'eval_decision',
      targetId: input.decisionId,
      correlationId: access.correlationId,
      metadata: { suiteKey: decision.suite_key, from: specRef(current), to: specRef(next) },
    });
    return { suiteKey: decision.suite_key, spec: next, ref: specRef(next), version };
  });
}

/** Return to the subject that was in use before the last promotion (one step). */
export async function rollbackPromotion(
  pool: Pool,
  access: WorkspaceAccess,
  input: { suiteKey: string },
): Promise<ActiveForecaster> {
  const key = SuiteKey.safeParse(input.suiteKey);
  if (!key.success) throw validation('invalid_suite_key', 'invalid suite key');
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    await lockSuiteKey(tx, actor.workspaceId, key.data);
    const active = await loadActive(tx, actor.workspaceId, key.data);
    if (!active || active.previous_subject === null || active.previous_ref === null) {
      throw conflict('nothing_to_roll_back', 'there is no earlier subject to return to');
    }
    const previous = parseSpec(active.previous_subject);
    const updated = await tx.query<{ version: number }>(
      `UPDATE app.eval_active
          SET subject = previous_subject, subject_ref = previous_ref, decision_id = NULL, previous_subject = NULL,
              previous_ref = NULL, version = version + 1, updated_by = $3, updated_at = clock_timestamp()
        WHERE workspace_id = $1 AND suite_key = $2
        RETURNING version`,
      [actor.workspaceId, key.data, actor.userId],
    );
    await tx.query(
      `INSERT INTO app.eval_promotions (tenant_id, workspace_id, id, suite_key, action, decision_id, from_ref, to_ref, actor_id)
       VALUES ($1, $2, $3, $4, 'rollback', NULL, $5, $6, $7)`,
      [
        actor.tenantId,
        actor.workspaceId,
        randomUUID(),
        key.data,
        active.subject_ref,
        active.previous_ref,
        actor.userId,
      ],
    );
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      action: 'learning.subject_rolled_back',
      outcome: 'success',
      targetType: 'eval_active',
      correlationId: access.correlationId,
      metadata: { suiteKey: key.data, from: active.subject_ref, to: active.previous_ref },
    });
    return { suiteKey: key.data, spec: previous, ref: specRef(previous), version: updated.rows[0]?.version ?? 0 };
  });
}

/** The forecaster in use for a suite key; the default baseline when nothing was promoted. */
export async function getActiveForecaster(
  pool: Pool,
  access: WorkspaceAccess,
  input: { suiteKey: string },
): Promise<ActiveForecaster> {
  const key = SuiteKey.safeParse(input.suiteKey);
  if (!key.success) throw validation('invalid_suite_key', 'invalid suite key');
  return withWorkspace(pool, access, async (tx, actor) => {
    requireCurator(actor);
    const active = await loadActive(tx, actor.workspaceId, key.data);
    if (!active) return { suiteKey: key.data, spec: DEFAULT_FORECASTER, ref: specRef(DEFAULT_FORECASTER), version: 0 };
    const spec = parseSpec(active.subject);
    return { suiteKey: key.data, spec, ref: specRef(spec), version: active.version };
  });
}
