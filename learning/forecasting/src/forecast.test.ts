// Forecasting baselines and the rolling-origin backtest. SYNTHETIC TEST DATA ONLY.
import { describe, expect, it } from 'vitest';
import { backtest, canBacktest, firstOrigin, forecast, ForecasterSpecSchema, SeriesSchema, specRef } from './index.js';

// Two weeks of a weekly pattern (Monday quiet, weekend busy), then a third week.
const WEEK = [10, 12, 12, 14, 20, 30, 25];
const SERIES = [...WEEK, ...WEEK, ...WEEK];

describe('forecast', () => {
  it('repeats the last value (naive)', () => {
    expect(forecast({ kind: 'naive' }, [1, 2, 3], 3)).toEqual([3, 3, 3]);
  });
  it('repeats the last season (seasonal naive), wrapping past one season', () => {
    expect(forecast({ kind: 'seasonal_naive', season: 3 }, [1, 2, 3, 4, 5, 6], 5)).toEqual([4, 5, 6, 4, 5]);
  });
  it('flat-lines the mean of the last window (moving average)', () => {
    expect(forecast({ kind: 'moving_average', window: 2 }, [1, 2, 3, 5], 2)).toEqual([4, 4]);
  });
  it('refuses a history shorter than the spec needs, and a bad horizon', () => {
    expect(() => forecast({ kind: 'seasonal_naive', season: 7 }, [1, 2, 3], 1)).toThrow(/needs at least 7/);
    expect(() => forecast({ kind: 'naive' }, [], 1)).toThrow(RangeError);
    expect(() => forecast({ kind: 'naive' }, [1], 0)).toThrow(/positive integer/);
    expect(() => forecast({ kind: 'naive' }, [1], 1.5)).toThrow(/positive integer/);
  });
  it('names specs stably', () => {
    expect(specRef({ kind: 'naive' })).toBe('naive');
    expect(specRef({ kind: 'seasonal_naive', season: 7 })).toBe('seasonal_naive:7');
    expect(specRef({ kind: 'moving_average', window: 28 })).toBe('moving_average:28');
  });
});

describe('input schemas', () => {
  it('accepts only the known forecasters, with bounded periods and no extra fields', () => {
    expect(ForecasterSpecSchema.safeParse({ kind: 'seasonal_naive', season: 7 }).success).toBe(true);
    for (const bad of [
      { kind: 'timesfm' },
      { kind: 'seasonal_naive', season: 1 },
      { kind: 'seasonal_naive', season: 367 },
      { kind: 'moving_average', window: 2.5 },
      { kind: 'naive', code: 'process.exit()' },
      'naive',
    ]) {
      expect(ForecasterSpecSchema.safeParse(bad).success).toBe(false);
    }
  });
  it('refuses empty, oversized, non-finite and huge series', () => {
    expect(SeriesSchema.safeParse([]).success).toBe(false);
    expect(SeriesSchema.safeParse(new Array(10_001).fill(1)).success).toBe(false);
    expect(SeriesSchema.safeParse([1, Number.NaN]).success).toBe(false);
    expect(SeriesSchema.safeParse([1, Number.POSITIVE_INFINITY]).success).toBe(false);
    expect(SeriesSchema.safeParse([1, 1e13]).success).toBe(false);
    expect(SeriesSchema.safeParse([-5, 0, 1e12]).success).toBe(true);
  });
});

describe('backtest', () => {
  const config = { horizon: 7, folds: 2 };

  it('scores only points after the first origin, on chronological windows', () => {
    expect(firstOrigin(SERIES.length, config)).toBe(7);
    const result = backtest({ kind: 'seasonal_naive', season: 7 }, SERIES, config);
    // A perfectly weekly series is forecast exactly by last week's values.
    expect(result).toEqual({ points: 14, mae: 0, rmse: 0, bias: 0 });
  });

  it('measures error, squared error and bias', () => {
    const result = backtest({ kind: 'naive' }, [0, 0, 2, 4], { horizon: 1, folds: 2 });
    // Origin 2: forecast 0 vs 2 (error -2). Origin 3: forecast 2 vs 4 (error -2).
    expect(result).toEqual({ points: 2, mae: 2, rmse: 2, bias: -2 });
  });

  it('ranks the seasonal baseline above naive on a seasonal series', () => {
    const naive = backtest({ kind: 'naive' }, SERIES, config);
    const seasonal = backtest({ kind: 'seasonal_naive', season: 7 }, SERIES, config);
    expect(seasonal.mae).toBeLessThan(naive.mae);
  });

  it('never lets a fold see its own test window', () => {
    // A spike only in the last window: a forecaster that could see it would predict it.
    const spiky = [...SERIES.slice(0, -1), 1000];
    const result = backtest({ kind: 'naive' }, spiky, { horizon: 1, folds: 1 });
    expect(result.mae).toBe(1000 - 30);
  });

  it('refuses a series too short for the spec and config', () => {
    expect(canBacktest({ kind: 'seasonal_naive', season: 7 }, 20, config)).toBe(false);
    expect(() => backtest({ kind: 'seasonal_naive', season: 7 }, SERIES.slice(0, 20), config)).toThrow(/too short/);
    expect(() => backtest({ kind: 'naive' }, [1, 2], { horizon: 2, folds: 1 })).toThrow(/too short/);
  });
});
