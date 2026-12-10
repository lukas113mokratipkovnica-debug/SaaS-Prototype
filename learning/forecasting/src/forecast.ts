import { z } from 'zod';

/**
 * Forecasting baselines (F6). These are the non-model methods every learned forecaster must beat
 * on a chronological backtest before it can be promoted (`@saas/learning-evals`). They are plain
 * arithmetic over a series of equally spaced observations, oldest first, so they run anywhere,
 * cost nothing and are fully reproducible.
 */

/** Longest series accepted, so one request cannot make the server do unbounded work. */
export const MAX_SERIES_LENGTH = 10_000;
/** Longest season or window: a year of daily observations. */
export const MAX_PERIOD = 366;

const Period = z.number().int().min(2).max(MAX_PERIOD);

/** The forecasters the server knows. Callers choose one of these; they never send code or a model. */
export const ForecasterSpecSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('naive') }).strict(),
  z.object({ kind: z.literal('seasonal_naive'), season: Period }).strict(),
  z.object({ kind: z.literal('moving_average'), window: Period }).strict(),
]);
export type ForecasterSpec = z.infer<typeof ForecasterSpecSchema>;

/** Largest absolute observation, so squared errors stay finite in double precision. */
export const MAX_ABS_VALUE = 1e12;

/** Observations, oldest first. `z.number()` already refuses NaN and Infinity. */
export const SeriesSchema = z.array(z.number().min(-MAX_ABS_VALUE).max(MAX_ABS_VALUE)).min(1).max(MAX_SERIES_LENGTH);

/** A stable text form of a spec, used as the subject reference in the evaluation registry. */
export function specRef(spec: ForecasterSpec): string {
  switch (spec.kind) {
    case 'naive':
      return 'naive';
    case 'seasonal_naive':
      return `seasonal_naive:${String(spec.season)}`;
    case 'moving_average':
      return `moving_average:${String(spec.window)}`;
  }
}

/** The number of past observations a spec needs before it can forecast. */
export function requiredHistory(spec: ForecasterSpec): number {
  switch (spec.kind) {
    case 'naive':
      return 1;
    case 'seasonal_naive':
      return spec.season;
    case 'moving_average':
      return spec.window;
  }
}

/**
 * Forecast `horizon` steps after the end of `history`.
 * - naive: every step repeats the last observation;
 * - seasonal_naive: each step repeats the observation one season earlier;
 * - moving_average: every step is the mean of the last `window` observations.
 */
export function forecast(spec: ForecasterSpec, history: readonly number[], horizon: number): number[] {
  if (!Number.isInteger(horizon) || horizon < 1) throw new RangeError('horizon must be a positive integer');
  const n = history.length;
  if (n < requiredHistory(spec))
    throw new RangeError(`${specRef(spec)} needs at least ${String(requiredHistory(spec))} observations`);
  const at = (i: number): number => {
    const value = history[i];
    if (value === undefined) throw new RangeError('index outside the history');
    return value;
  };
  const out: number[] = [];
  switch (spec.kind) {
    case 'naive': {
      const last = at(n - 1);
      for (let h = 0; h < horizon; h++) out.push(last);
      return out;
    }
    case 'seasonal_naive': {
      for (let h = 0; h < horizon; h++) out.push(at(n - spec.season + (h % spec.season)));
      return out;
    }
    case 'moving_average': {
      let sum = 0;
      for (let i = n - spec.window; i < n; i++) sum += at(i);
      const mean = sum / spec.window;
      for (let h = 0; h < horizon; h++) out.push(mean);
      return out;
    }
  }
}
