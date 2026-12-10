import { randomUUID } from 'node:crypto';
import type { Pool } from '@saas/db';
import { AlertmanagerWebhookSchema, ingestAlertmanagerWebhook, verifyBearer } from '@saas/durable-tasks';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';

/**
 * Internal incident intake (F5-05): Alertmanager posts its v4 webhook here. It runs in the worker,
 * which already connects as app_worker (the only role that may write incidents), so the public API
 * gains no privilege. It listens only when a token is configured, on 127.0.0.1 by default.
 *
 * Order of checks: the bearer token is verified before the body is read, so an unauthenticated
 * caller cannot make the process parse anything; the body is capped and validated before any
 * database write. Errors use the platform's structured shape and never echo input.
 */
export interface IntakeOptions {
  pool: Pool;
  /** Shared secret Alertmanager sends as `Authorization: Bearer <token>`; at least 32 characters. */
  token: string;
  /** Largest accepted body; Alertmanager sends at most a few hundred alerts. */
  bodyLimitBytes?: number;
}

export const INTAKE_PATH = '/internal/alertmanager';

function fail(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  const correlationId = reply.request.id;
  return reply.code(status).send({ error: { code, message, correlationId } });
}

export function buildIntake(options: IntakeOptions): FastifyInstance {
  if (options.token.length < 32) throw new Error('webhook token must be at least 32 characters');
  const app = Fastify({
    logger: false,
    bodyLimit: options.bodyLimitBytes ?? 256 * 1024,
    // A slow client cannot hold a connection open indefinitely.
    requestTimeout: 10_000,
    connectionTimeout: 10_000,
    genReqId: () => randomUUID(),
  });
  // JSON only: Alertmanager sends nothing else, so the plain-text parser is not offered.
  app.removeContentTypeParser('text/plain');

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('x-correlation-id', request.id);
    if (request.url !== INTAKE_PATH || request.method !== 'POST') {
      return fail(reply, 404, 'not_found', 'Not found.');
    }
    if (!verifyBearer(request.headers.authorization, options.token)) {
      return fail(reply, 401, 'unauthenticated', 'Authentication required.');
    }
    return undefined;
  });

  app.post(INTAKE_PATH, async (request, reply) => {
    const parsed = AlertmanagerWebhookSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, 'validation_failed', 'The webhook body is invalid.');
    const result = await ingestAlertmanagerWebhook(options.pool, parsed.data);
    return reply.code(200).send(result);
  });

  app.setErrorHandler((error: { statusCode?: number }, _request, reply) => {
    const status = error.statusCode;
    if (status === 413) return fail(reply, 413, 'payload_too_large', 'The webhook body is too large.');
    if (status === 415) return fail(reply, 415, 'unsupported_media_type', 'Send application/json.');
    if (status !== undefined && status >= 400 && status < 500) {
      return fail(reply, 400, 'validation_failed', 'The webhook body is invalid.');
    }
    return fail(reply, 500, 'internal_error', 'The incident could not be recorded.');
  });

  return app;
}
