export type { ForecasterSpec } from './forecast.js';
export {
  forecast,
  ForecasterSpecSchema,
  MAX_ABS_VALUE,
  MAX_PERIOD,
  MAX_SERIES_LENGTH,
  requiredHistory,
  SeriesSchema,
  specRef,
} from './forecast.js';
export type { BacktestConfig, BacktestResult } from './backtest.js';
export { backtest, BacktestConfigSchema, canBacktest, firstOrigin } from './backtest.js';
