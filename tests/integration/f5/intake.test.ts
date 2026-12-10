// F5-05 incident intake over HTTP: the worker's internal Alertmanager webhook endpoint against a
// real PostgreSQL. SYNTHETIC TEST DATA ONLY; the token below is a test value, not a credential.
import { randomBytes, randomUUID } from 'node:crypto';
import { withContext } from '@saas/db';
import { buildIntake, INTAKE_PATH } from '@saas/worker';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runtime, worker } from './fixtures.js';

const token = randomBytes(32).toString('hex');
let intake: FastifyInstance;

beforeAll(async () => {
  intake = buildIntake({ pool: worker, token });
  await intake.ready();
});

afterAll(async () => {
  await intake.close();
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
