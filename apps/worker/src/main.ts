import { ConfigError, loadConfig } from '@saas/config';
import { createPool } from '@saas/db';
import { runWorker } from './index.js';

/** Process entry point: connect as app_worker and dispatch the outbox until SIGTERM / SIGINT. */
async function main(): Promise<void> {
  const config = loadConfig(process.env, { require: ['DATABASE_WORKER_URL'] });
  const url = config.DATABASE_WORKER_URL;
  if (url === undefined) throw new ConfigError([{ variable: 'DATABASE_WORKER_URL', message: 'is required' }]);
  const pool = createPool(url, { max: 4, applicationName: 'saas-worker' });
  const controller = new AbortController();
  process.once('SIGTERM', () => {
    controller.abort();
  });
  process.once('SIGINT', () => {
    controller.abort();
  });
  // Structured, value-free logs: counts and error names only (no payloads, no URLs).
  const log = (record: Record<string, unknown>): void => {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), service: 'worker', ...record })}\n`);
  };
  log({ msg: 'starting' });
  await runWorker({
    pool,
    signal: controller.signal,
    onBatch: (result) => {
      log({ msg: 'batch', ...result });
    },
    onError: (error) => {
      log({ msg: 'poll failed', error: error instanceof Error ? error.name : 'unknown' });
    },
  });
  await pool.end();
  log({ msg: 'stopped' });
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : 'worker failed to start');
  process.exitCode = 1;
});
