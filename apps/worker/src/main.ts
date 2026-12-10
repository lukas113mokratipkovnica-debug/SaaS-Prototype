import { hostname } from 'node:os';
import { ConfigError, loadConfig } from '@saas/config';
import { createPool } from '@saas/db';
import { buildIntake, runSupervisor, runWorker } from './index.js';

/**
 * Process entry point: connect as app_worker, dispatch the outbox, run the F5 supervisor
 * (sweep, reclaim, health evaluation, SLA incidents, capacity samples) and, when a token is
 * configured, the internal incident intake, until SIGTERM / SIGINT.
 * Durable task handlers are registered by the modules that own task kinds (`runTaskWorker`);
 * none is registered yet, so this process claims no tasks.
 */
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
  const host = hostname()
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]/g, '-')
    .slice(0, 60);
  log({ msg: 'starting', zone: config.WORKER_ZONE, host });
  // Incident intake: only when a token is configured (the address is logged, the token never).
  const intake =
    config.ALERT_WEBHOOK_TOKEN === undefined ? null : buildIntake({ pool, token: config.ALERT_WEBHOOK_TOKEN });
  if (intake) {
    await intake.listen({ host: config.WORKER_HTTP_HOST, port: config.WORKER_HTTP_PORT });
    log({ msg: 'incident intake listening', host: config.WORKER_HTTP_HOST, port: config.WORKER_HTTP_PORT });
    controller.signal.addEventListener('abort', () => void intake.close(), { once: true });
  }
  await Promise.all([
    runWorker({
      pool,
      signal: controller.signal,
      onBatch: (result) => {
        log({ msg: 'batch', ...result });
      },
      onError: (error) => {
        log({ msg: 'poll failed', error: error instanceof Error ? error.name : 'unknown' });
      },
    }),
    runSupervisor({
      pool,
      signal: controller.signal,
      onTick: (tick) => {
        log({
          msg: 'supervisor tick',
          sweep: tick.sweep,
          reclaim: tick.reclaim,
          transitions: tick.evaluations.filter((e) => e.result.changed).length,
          incidentsOpened: tick.incidentsOpened,
          incidentsResolved: tick.incidentsResolved,
        });
      },
      onError: (error) => {
        log({ msg: 'supervisor tick failed', error: error instanceof Error ? error.name : 'unknown' });
      },
    }),
  ]);
  await intake?.close();
  await pool.end();
  log({ msg: 'stopped' });
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : 'worker failed to start');
  process.exitCode = 1;
});
