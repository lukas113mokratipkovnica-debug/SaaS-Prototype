-- migrate:up
-- The schema invariant test forbids floating-point columns in schema app. Evaluation metrics are
-- stored as exact numerics instead (12 decimal places, far finer than any metric the backtest
-- reports). The append-only trigger fires on row UPDATE only, which a column type change does not
-- run; the rewrite keeps every value. The CHECK constraints keep refusing negative values,
-- infinity and NaN.

ALTER TABLE app.eval_runs DROP CONSTRAINT eval_runs_primary_value_check;
ALTER TABLE app.eval_runs DROP CONSTRAINT eval_runs_guard_value_check;
ALTER TABLE app.eval_runs
  ALTER COLUMN primary_value TYPE numeric(38, 12) USING round(primary_value::numeric, 12),
  ALTER COLUMN guard_value TYPE numeric(38, 12) USING round(guard_value::numeric, 12);
ALTER TABLE app.eval_runs
  ADD CONSTRAINT eval_runs_primary_value_check CHECK (primary_value >= 0 AND primary_value < 'Infinity'),
  ADD CONSTRAINT eval_runs_guard_value_check CHECK (guard_value >= 0 AND guard_value < 'Infinity');

-- migrate:down
ALTER TABLE app.eval_runs
  ALTER COLUMN primary_value TYPE double precision,
  ALTER COLUMN guard_value TYPE double precision;
