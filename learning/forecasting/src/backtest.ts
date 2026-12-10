import { z } from 'zod';
import type { ForecasterSpec } from './forecast.js';
import { forecast, requiredHistory, specRef } from './forecast.js';

/**
 * Rolling-origin backtest. The last `folds × horizon` observations are split into `folds`
 * consecutive test windows; for each window the forecaster sees only the observations before it
 * (a chronological split, never a random one), forecasts `horizon` steps and is scored against
 * what really happened. Every fold of every spec uses the same windows, so two specs evaluated on
 * the same series and config are compared on exactly the same points.
 */
export const BacktestConfigSchema = z
  .object({
    horizon: z.number().int().min(1).max(366),
    folds: z.number().int().min(1).max(52),
  })
  .strict();
export type BacktestConfig = z.infer<typeof BacktestConfigSchema>;

export interface BacktestResult {
  /** Number of forecast points scored (folds × horizon). */
  points: number;
  /** Mean absolute error: the primary metric (lower is better). */
  mae: number;
  /** Root mean squared error: the guard metric, punishes large misses (lower is better). */
  rmse: number;
  /** Mean of forecast minus actual: positive means the forecaster over-predicts. */
  bias: number;
}

/** The first observation index that is forecast; everything before it is training history only. */
export function firstOrigin(seriesLength: number, config: BacktestConfig): number {
  return seriesLength - config.folds * config.horizon;
}

/** Whether `spec` can be backtested on a series of this length with this config. */
export function canBacktest(spec: ForecasterSpec, seriesLength: number, config: BacktestConfig): boolean {
  return firstOrigin(seriesLength, config) >= requiredHistory(spec);
}

export function backtest(spec: ForecasterSpec, series: readonly number[], config: BacktestConfig): BacktestResult {
  const start = firstOrigin(series.length, config);
  if (!canBacktest(spec, series.length, config)) {
    throw new RangeError(
      `series too short to backtest ${specRef(spec)} with ${String(config.folds)} folds of ${String(config.horizon)}`,
    );
  }
  let absSum = 0;
  let sqSum = 0;
  let errSum = 0;
  let points = 0;
  for (let fold = 0; fold < config.folds; fold++) {
    const origin = start + fold * config.horizon;
    const predicted = forecast(spec, series.slice(0, origin), config.horizon);
    for (let h = 0; h < config.horizon; h++) {
      const actual = series[origin + h];
      const guess = predicted[h];
      if (actual === undefined || guess === undefined) throw new RangeError('backtest window outside the series');
      const error = guess - actual;
      absSum += Math.abs(error);
      sqSum += error * error;
      errSum += error;
      points++;
    }
  }
  return { points, mae: absSum / points, rmse: Math.sqrt(sqSum / points), bias: errSum / points };
}
