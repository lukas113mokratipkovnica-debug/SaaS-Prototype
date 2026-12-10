import { randomUUID } from 'node:crypto';
import type { Pool } from '@saas/db';
import { AlertmanagerWebhookSchema, ingestAlertmanagerWebhook, slaReport, verifyBearer } from '@saas/durable-tasks';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { METRICS_CONTENT_TYPE, renderMetrics, sharedLoad } from './metrics.js';

/**
 * The worker's internal HTTP server (F5-05). It runs in the worker, which already connects as
 * app_worker (the only role that may write incidents and read every worker's health), so the
 * public API gains no privilege. It listens on 127.0.0.1 by default and serves two routes, each
 * open only when its own token is configured:
 *
 * - `POST /internal/alertmanager`: Alertmanager's v4 webhook opens and resolves incidents.
 * - `GET /metrics`: Prometheus scrapes the F5 gauges (queue, dead letter, workers, incidents).
 *
 * Order of checks: the route and its bearer token are verified before the body is read, so an
 * unauthenticated caller cannot make the process parse anything; the body is capped and
 * validated before any database write. The two tokens must differ, so the scraper cannot write
 * incidents. Errors use the platform's structured shape and never echo input.
 */
export interface IntakeOptions {
  pool: Pool;
  /** Shared secret Alertmanager sends as `Authorization: Bearer <token>`; at least 32 characters. */
  token?: string;
  /** Shared secret Prometheus sends when it scrapes `/metrics`; at least 32 characters. */
  metricsToken?: string;
  /** Largest accepted body; Alertmanager sends at most a few hundred alerts. */
  bodyLimitBytes?: number;
  /** A scrape reuses the last report for this long; concurrent scrapes share one. Default 10 s. */
  metricsCacheMs?: number;
  /** Called for every 5xx, with the error's name only (never a message, body or value). */
  onError?: (record: { error: string; correlationId: string }) => void;
}

/** A scrape's database work stops after this long; the scrape then fails and the target reads as down. */
const SCRAPE_STATEMENT_TIMEOUT_MS = 5_000;

export const INTAKE_PATH = '/internal/alertmanager';
export const METRICS_PATH = '/metrics';

function fail(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  const correlationId = reply.request.id;
  return reply.code(status).send({ error: { code, message, correlationId } });
}

export function buildIntake(options: IntakeOptions): FastifyInstance {
  const { token, metricsToken } = options;
  if (token === undefined && metricsToken === undefined) throw new Error('no route is configured');
  for (const t of [token, metricsToken]) {
    if (t !== undefined && t.length < 32) throw new Error('each token must be at least 32 characters');
  }
  if (token !== undefined && token === metricsToken) throw new Error('the webhook and metrics tokens must differ');

  // Only configured routes exist; anything else, a closed route included, is not found.
  const routes = new Map<string, string>();
  if (token !== undefined) routes.set(`POST ${INTAKE_PATH}`, token);
  if (metricsToken !== undefined) routes.set(`GET ${METRICS_PATH}`, metricsToken);

  const app = Fastify({
    logger: false,
    bodyLimit: options.bodyLimitBytes ?? 256 * 1024,
    // A slow client cannot hold a connection open indefinitely.
    requestTimeout: 10_000,
    connectionTimeout: 10_000,
    genReqId: () => randomUUID(),
    // A URL the router cannot decode never reaches the hooks: answer it in the platform's shape,
    // without echoing the path (the framework's default reply quotes it).
    frameworkErrors: (_error, request, reply) => {
      void reply.header('x-correlation-id', request.id);
      void fail(reply, 400, 'validation_failed', 'The request is invalid.');
    },
  });
  // JSON only: Alertmanager sends nothing else, so the plain-text parser is not offered.
  app.removeContentTypeParser('text/plain');

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('x-correlation-id', request.id);
    const expected = routes.get(`${request.method} ${request.url}`);
    if (expected === undefined) return fail(reply, 404, 'not_found', 'Not found.');
    if (!verifyBearer(request.headers.authorization, expected)) {
      return fail(reply, 401, 'unauthenticated', 'Authentication required.');
    }
    return undefined;
  });

  if (token !== undefined) {
    app.post(INTAKE_PATH, async (request, reply) => {
      const parsed = AlertmanagerWebhookSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, 'validation_failed', 'The webhook body is invalid.');
      const result = await ingestAlertmanagerWebhook(options.pool, parsed.data);
      return reply.code(200).send(result);
    });
  }

  if (metricsToken !== undefined) {
    const scrape = sharedLoad(
      async () => renderMetrics(await slaReport(options.pool, { statementTimeoutMs: SCRAPE_STATEMENT_TIMEOUT_MS })),
      options.metricsCacheMs ?? 10_000,
    );
    app.get(METRICS_PATH, async (_request, reply) => {
      const body = await scrape();
      return reply.code(200).header('cache-control', 'no-store').type(METRICS_CONTENT_TYPE).send(body);
    });
  }

  app.setErrorHandler((error: { statusCode?: number; name?: string }, request, reply) => {
    const status = error.statusCode;
    if (status === 413) return fail(reply, 413, 'payload_too_large', 'The request body is too large.');
    if (status === 415) return fail(reply, 415, 'unsupported_media_type', 'Send application/json.');
    if (status !== undefined && status >= 400 && status < 500) {
      return fail(reply, 400, 'validation_failed', 'The request body is invalid.');
    }
    // A failed scrape answers 500, so Prometheus records the target as down.
    options.onError?.({ error: typeof error.name === 'string' ? error.name : 'unknown', correlationId: request.id });
    return fail(reply, 500, 'internal_error', 'The request could not be completed.');
  });

  return app;
}
