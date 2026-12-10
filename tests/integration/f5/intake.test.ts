// F5-05 incident intake over HTTP: the worker's internal Alertmanager webhook endpoint against a
// real PostgreSQL. SYNTHETIC TEST DATA ONLY; the token below is a test value, not a credential.
import { randomBytes, randomUUID } from 'node:crypto';
import { withContext } from '@saas/db';
import { buildIntake, INTAKE_PATH, METRICS_PATH } from '@saas/worker';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '@saas/db';
import { enqueueIn, healthyWorker, newOrgs, requireEnv, runtime, uniqueKind, worker } from './fixtures.js';

const token = randomBytes(32).toString('hex');
const metricsToken = randomBytes(32).toString('hex');
let intake: FastifyInstance;
let both: FastifyInstance;

beforeAll(async () => {
  intake = buildIntake({ pool: worker, token });
  both = buildIntake({ pool: worker, token, metricsToken });
  await Promise.all([intake.ready(), both.ready()]);
});

afterAll(async () => {
  await Promise.all([intake.close(), both.close()]);
  await runtime.end();
  await worker.end();
});

function body(status: 'firing' | 'resolved', fingerprint: string) {
  return {
    version: '4',
    groupKey: '{}:{alertname="WorkerQuarantined"}',
    status,
    receiver: 'saas-incidents',
    alerts: [{ status, labels: { alertname: 'WorkerQuarantined', severity: 'critical' }, fingerprint }],
  };
}

async function incidents(fingerprint: string) {
  return withContext(worker, {}, async (tx) => {
    const r = await tx.query<{ status: string; occurrences: number }>(
      `SELECT status, occurrences FROM app.incidents WHERE dedup_key = $1 ORDER BY first_seen_at`,
      [`alertmanager:${fingerprint}`],
    );
    return r.rows;
  });
}

const post = (payload: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  intake.inject({ method: 'POST', url: INTAKE_PATH, headers, payload: payload as string });

describe('incident intake on the worker', () => {
  it('records a firing alert, counts a repeat and resolves it', async () => {
    const fp = randomUUID().slice(0, 16);
    const opened = await post(body('firing', fp));
    expect(opened.statusCode).toBe(200);
    expect(opened.json()).toEqual({ opened: 1, repeated: 0, resolved: 0 });
    expect(opened.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect((await post(body('firing', fp))).json()).toEqual({ opened: 0, repeated: 1, resolved: 0 });
    expect((await post(body('resolved', fp))).json()).toEqual({ opened: 0, repeated: 0, resolved: 1 });
    expect(await incidents(fp)).toEqual([{ status: 'resolved', occurrences: 2 }]);
  });

  it('refuses a missing or wrong token before reading the body, and writes nothing', async () => {
    const fp = randomUUID().slice(0, 16);
    for (const headers of [
      {},
      { authorization: `Bearer ${randomBytes(32).toString('hex')}` },
      { authorization: token },
      { authorization: `Basic ${token}` },
    ]) {
      const refused = await post(body('firing', fp), headers);
      expect(refused.statusCode).toBe(401);
      expect(refused.json()).toMatchObject({ error: { code: 'unauthenticated' } });
    }
    // An unauthenticated malformed body is refused as unauthenticated, not parsed.
    const garbage = await intake.inject({
      method: 'POST',
      url: INTAKE_PATH,
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(garbage.statusCode).toBe(401);
    expect(await incidents(fp)).toEqual([]);
  });

  it('refuses invalid, oversized and non-JSON bodies without writing, and echoes no input', async () => {
    const fp = randomUUID().slice(0, 16);
    const invalid = await post({ ...body('firing', fp), version: '3' });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: { code: 'validation_failed' } });
    expect(invalid.body).not.toContain(fp);

    const malformed = await intake.inject({
      method: 'POST',
      url: INTAKE_PATH,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(malformed.statusCode).toBe(400);

    const text = await intake.inject({
      method: 'POST',
      url: INTAKE_PATH,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      payload: 'hello',
    });
    expect(text.statusCode).toBe(415);

    const small = buildIntake({ pool: worker, token, bodyLimitBytes: 256 });
    try {
      const large = await small.inject({
        method: 'POST',
        url: INTAKE_PATH,
        headers: { authorization: `Bearer ${token}` },
        payload: { ...body('firing', fp), groupKey: 'x'.repeat(512) },
      });
      expect(large.statusCode).toBe(413);
      expect(large.json()).toMatchObject({ error: { code: 'payload_too_large' } });
    } finally {
      await small.close();
    }
    expect(await incidents(fp)).toEqual([]);
  });

  it('serves nothing but the webhook, and refuses a short token at start', async () => {
    const other = await intake.inject({
      method: 'GET',
      url: INTAKE_PATH,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(other.statusCode).toBe(404);
    const elsewhere = await intake.inject({ method: 'POST', url: '/', headers: { authorization: `Bearer ${token}` } });
    expect(elsewhere.statusCode).toBe(404);
    expect(other.headers['x-powered-by']).toBeUndefined();
    expect(other.headers.server).toBeUndefined();
    expect(() => buildIntake({ pool: worker, token: 'too-short' })).toThrow('at least 32 characters');
  });
});

describe('metrics route on the worker', () => {
  const scrape = (server: FastifyInstance, headers: Record<string, string>) =>
    server.inject({ method: 'GET', url: METRICS_PATH, headers });

  it('serves the F5 gauges to the scraper, counting tasks across workspaces without naming them', async () => {
    const [alpha, beta] = await newOrgs();
    const workerNode = await healthyWorker('metrics');
    const kind = uniqueKind('metrics');
    const ids = [await enqueueIn(alpha, { kind }), await enqueueIn(alpha, { kind }), await enqueueIn(beta, { kind })];
    const res = await scrape(both, { authorization: `Bearer ${metricsToken}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body).toContain(`saas_durable_tasks{kind="${kind}",status="queued"} 3\n`);
    expect(res.body).toMatch(new RegExp(`saas_durable_task_oldest_queued_seconds\\{kind="${kind}"\\} \\d`));
    expect(res.body).toMatch(/^saas_incidents_open\{severity="critical"\} \d+$/m);
    // No tenant, workspace or task identifier ever appears in a scrape.
    for (const id of [alpha.tenantId, alpha.workspaceId, beta.tenantId, beta.workspaceId, workerNode, ...ids]) {
      expect(res.body).not.toContain(id);
    }
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers.server).toBeUndefined();
  });

  it('refuses a missing or wrong token, and keeps the two tokens apart', async () => {
    for (const headers of [
      {},
      { authorization: `Bearer ${randomBytes(32).toString('hex')}` },
      { authorization: metricsToken },
      // The webhook token cannot scrape, and the metrics token cannot write incidents.
      { authorization: `Bearer ${token}` },
    ]) {
      const refused = await scrape(both, headers);
      expect(refused.statusCode).toBe(401);
      expect(refused.json()).toMatchObject({ error: { code: 'unauthenticated' } });
      expect(refused.body).not.toContain('saas_');
    }
    const fp = randomUUID().slice(0, 16);
    const write = await both.inject({
      method: 'POST',
      url: INTAKE_PATH,
      headers: { authorization: `Bearer ${metricsToken}` },
      payload: body('firing', fp),
    });
    expect(write.statusCode).toBe(401);
    expect(await incidents(fp)).toEqual([]);
  });

  it('exists only when its token is configured, and refuses equal or short tokens', async () => {
    // The intake-only server has no metrics route, whatever the caller sends.
    expect((await scrape(intake, { authorization: `Bearer ${metricsToken}` })).statusCode).toBe(404);
    expect((await scrape(intake, { authorization: `Bearer ${token}` })).statusCode).toBe(404);
    const metricsOnly = buildIntake({ pool: worker, metricsToken });
    try {
      expect((await scrape(metricsOnly, { authorization: `Bearer ${metricsToken}` })).statusCode).toBe(200);
      const closed = await metricsOnly.inject({
        method: 'POST',
        url: INTAKE_PATH,
        headers: { authorization: `Bearer ${token}` },
        payload: body('firing', randomUUID().slice(0, 16)),
      });
      expect(closed.statusCode).toBe(404);
      // A query string is not a way around the exact route match.
      expect((await metricsOnly.inject({ method: 'GET', url: `${METRICS_PATH}?x=1` })).statusCode).toBe(404);
    } finally {
      await metricsOnly.close();
    }
    expect(() => buildIntake({ pool: worker, token, metricsToken: token })).toThrow('must differ');
    expect(() => buildIntake({ pool: worker, metricsToken: 'too-short' })).toThrow('at least 32 characters');
    expect(() => buildIntake({ pool: worker })).toThrow('no route is configured');
  });

  it('answers other methods, spellings and undecodable paths without reaching a handler or echoing them', async () => {
    const auth = { authorization: `Bearer ${metricsToken}` };
    for (const [method, url] of [
      ['HEAD', METRICS_PATH],
      ['GET', `${METRICS_PATH}/`],
      ['GET', '/%6Detrics'],
      ['GET', '/METRICS'],
    ] as const) {
      expect((await both.inject({ method, url, headers: auth })).statusCode).toBe(404);
    }
    const bad = '/%E0%A4%A';
    for (const server of [both, intake]) {
      const res = await server.inject({ method: 'POST', url: bad });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: { code: 'validation_failed' } });
      expect(res.body).not.toContain('%E0');
      expect(res.body).not.toContain('FST_');
      expect(res.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('answers a failed scrape with 500, reports only the error name, and does not keep the failure', async () => {
    const closed = createPool(requireEnv('DATABASE_WORKER_URL'), { max: 1, applicationName: 'f5-closed' });
    await closed.end();
    const records: { error: string; correlationId: string }[] = [];
    const server = buildIntake({ pool: closed, metricsToken, onError: (r) => records.push(r) });
    try {
      const res = await scrape(server, { authorization: `Bearer ${metricsToken}` });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toMatchObject({ error: { code: 'internal_error' } });
      expect(res.body).not.toContain('pool');
      expect(records).toEqual([{ error: 'Error', correlationId: res.headers['x-correlation-id'] }]);
      // The failure is not cached: the next scrape tries the database again.
      expect((await scrape(server, { authorization: `Bearer ${metricsToken}` })).statusCode).toBe(500);
      expect(records).toHaveLength(2);
    } finally {
      await server.close();
    }
  });
});
