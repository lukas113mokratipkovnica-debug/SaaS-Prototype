// F3 business modules over HTTP: Workflow A (catalog to order) and Workflow B (booking) through the
// real apps/api (session cookie, CSRF, module host, Idempotency-Key), against migrated PostgreSQL
// as app_runtime. Each route group has a positive test and unauthenticated, unauthorized,
// cross-tenant or not-entitled twins. SYNTHETIC TEST DATA ONLY. Fails, never skips, without a DB.
import { randomUUID } from 'node:crypto';
import { buildApp, businessModules, createOidcLogin, loadApiConfig, productionBusinessModules } from '@saas/api';
import { createSession, csrfTokenFor, provisionUser, type VerifiedLogin } from '@saas/identity';
import type { EntitlementGate } from '@saas/module-kernel';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_DAY, ALL_MODULES, BUSINESS_HOURS, DEFAULT_SETTINGS, localDate, runtimePool } from './fixtures.js';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL.`);
  return value;
}

const API_ORIGIN = 'http://127.0.0.1:39101';
const WEB_ORIGIN = 'http://127.0.0.1:39102';
const ISSUER = 'https://idp.f3-http.invalid';
const suffix = () => randomUUID().slice(0, 8);
const key = () => `key-${randomUUID()}`;

const migrator = new pg.Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 1 });

/** Test entitlement gate: workspaces get modules as the tests enable them (deny by default). */
const enabled = new Map<string, Set<string>>();
const gate: EntitlementGate = {
  isEnabled: (_tx, workspaceId, moduleId) => Promise.resolve(enabled.get(workspaceId)?.has(moduleId) ?? false),
};

let app: FastifyInstance;

interface User {
  userId: string;
  email: string;
  cookie: string;
  csrf: string;
  ip: string;
}

let clients = 0;
async function newUser(label: string, overrides: Partial<VerifiedLogin> = {}): Promise<User> {
  const email = `${label}-${suffix()}@example.test`;
  const login: VerifiedLogin = {
    issuer: ISSUER,
    subject: `${label}-${randomUUID()}`,
    email,
    emailVerified: true,
    name: label,
    authTime: new Date(),
    acr: null,
    amr: ['pwd'],
    ...overrides,
  };
  const result = await provisionUser(runtimePool, login, `test-${randomUUID()}`);
  if (!result.ok) throw new Error('provisioning failed');
  const session = await createSession(runtimePool, { userId: result.userId, login });
  clients += 1;
  return {
    userId: result.userId,
    email,
    cookie: `session=${session.token}`,
    csrf: csrfTokenFor(session.token),
    ip: `10.9.${(clients >> 8) & 255}.${clients & 255}`,
  };
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';

function call(
  method: Method,
  url: string,
  user: User | null,
  options: { body?: unknown; key?: string } = {},
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {};
  if (user) {
    headers.cookie = user.cookie;
    if (method !== 'GET') {
      headers['x-csrf-token'] = user.csrf;
      headers.origin = WEB_ORIGIN;
    }
  }
  if (options.key !== undefined) headers['idempotency-key'] = options.key;
  const request: InjectOptions = { method, url, headers, ...(user ? { remoteAddress: user.ip } : {}) };
  if (options.body !== undefined) request.payload = options.body as NonNullable<InjectOptions['payload']>;
  return app.inject(request);
}

const errorOf = (res: LightMyRequestResponse) =>
  res.json<{ error: { code: string; details?: { reason?: string } } }>().error;

interface Org {
  workspaceId: string;
  owner: User;
  customer: User;
  operator: User;
  base: string;
}

async function newOrg(label: string): Promise<Org> {
  const owner = await newUser(`${label}-owner`);
  const s = suffix();
  const created = await call('POST', '/v1/organizations', owner, {
    body: { tenantName: `${label} Ltd`, tenantSlug: `${label}-${s}`, workspaceName: 'Main', workspaceSlug: `m-${s}` },
  });
  expect(created.statusCode).toBe(201);
  const { workspaceId } = created.json<{ workspaceId: string }>();
  const join = async (role: string): Promise<User> => {
    const user = await newUser(`${label}-${role}`);
    const inv = await call('POST', `/v1/workspaces/${workspaceId}/invitations`, owner, {
      key: key(),
      body: { email: user.email, role },
    });
    expect(inv.statusCode).toBe(201);
    const accepted = await call('POST', '/v1/invitations/accept', user, {
      body: { token: inv.json<{ token: string }>().token },
    });
    expect(accepted.statusCode).toBe(200);
    return user;
  };
  return {
    workspaceId,
    owner,
    customer: await join('customer'),
    operator: await join('operator'),
    base: `/v1/workspaces/${workspaceId}`,
  };
}

async function configure(org: Org): Promise<void> {
  enabled.set(org.workspaceId, new Set(ALL_MODULES));
  const settings = await call('PUT', `${org.base}/operations/settings`, org.owner, {
    key: key(),
    body: DEFAULT_SETTINGS,
  });
  expect(settings.statusCode).toBe(200);
  for (const [scope, entries] of [
    ['orders', ALL_DAY],
    ['bookings', BUSINESS_HOURS],
  ] as const) {
    const hours = await call('PUT', `${org.base}/operations/opening-hours`, org.owner, {
      key: key(),
      body: { scope, resourceId: null, entries },
    });
    expect(hours.statusCode).toBe(200);
  }
}

let a: Org;
let b: Org;

beforeAll(async () => {
  const config = loadApiConfig({
    APP_ENV: 'test',
    NODE_ENV: 'test',
    DATABASE_URL: requireEnv('DATABASE_URL'),
    API_PUBLIC_ORIGIN: API_ORIGIN,
    WEB_ORIGIN,
    OIDC_ISSUER: ISSUER,
    OIDC_CLIENT_ID: 'f3-http-test',
  });
  app = await buildApp({
    config,
    pool: runtimePool,
    logger: false,
    modules: businessModules({ entitlements: gate }),
    // Never contacted: the tests create sessions directly; discovery is lazy.
    oidc: createOidcLogin({
      issuer: new URL(ISSUER),
      clientId: 'f3-http-test',
      redirectUri: `${API_ORIGIN}/cb`,
      allowInsecure: false,
    }),
  });
  a = await newOrg('f3alpha');
  b = await newOrg('f3beta');
  await configure(a);
  await configure(b);
});

afterAll(async () => {
  await app.close();
  await migrator.end();
});

describe('Workflow A over HTTP: catalog to order', () => {
  it('lets staff list a product, a customer order it, and staff confirm it', async () => {
    const item = await call('POST', `${a.base}/catalog/items`, a.owner, {
      key: key(),
      body: { sku: `TEA-${suffix()}`, kind: 'product', name: 'Green tea', priceMinor: 450, currency: 'EUR' },
    });
    expect(item.statusCode).toBe(201);
    const itemId = item.json<{ id: string }>().id;

    const listed = await call('GET', `${a.base}/catalog/items`, a.customer);
    expect(listed.statusCode).toBe(200);
    expect(listed.json<{ items: { id: string }[] }>().items.map((i) => i.id)).toContain(itemId);

    expect((await call('GET', `${a.base}/customers/me`, a.customer)).json()).toEqual({ profile: null });
    const profile = await call('PUT', `${a.base}/customers/me`, a.customer, {
      key: key(),
      body: { displayName: 'Ana Test', reminderConsent: true },
    });
    expect(profile.statusCode).toBe(201);

    const orderKey = key();
    const body = { lines: [{ catalogItemId: itemId, quantity: 2 }], expectedTotalMinor: 900, note: 'No sugar' };
    const placed = await call('POST', `${a.base}/orders`, a.customer, { key: orderKey, body });
    expect(placed.statusCode).toBe(201);
    expect(placed.headers['idempotent-replayed']).toBe('false');
    const order = placed.json<{ id: string; status: string; totalMinor: number; version: number }>();
    expect(order).toMatchObject({ status: 'submitted', totalMinor: 900 });
    // The same key replays the stored response; a different body with it is refused.
    const replay = await call('POST', `${a.base}/orders`, a.customer, { key: orderKey, body });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json<{ id: string }>().id).toBe(order.id);
    const reused = await call('POST', `${a.base}/orders`, a.customer, {
      key: orderKey,
      body: { ...body, note: 'changed' },
    });
    expect(reused.statusCode).toBe(409);
    expect(errorOf(reused).code).toBe('idempotency_conflict');

    // Repricing is refused, never applied silently.
    const stale = await call('POST', `${a.base}/orders`, a.customer, {
      key: key(),
      body: { ...body, expectedTotalMinor: 800 },
    });
    expect(stale.statusCode).toBe(409);
    expect(errorOf(stale)).toMatchObject({ code: 'conflict', details: { reason: 'price_changed' } });

    const mine = await call('GET', `${a.base}/orders/mine`, a.customer);
    expect(mine.json<{ items: { id: string }[] }>().items.map((o) => o.id)).toEqual([order.id]);
    expect((await call('GET', `${a.base}/orders/${order.id}`, a.customer)).statusCode).toBe(200);

    const queue = await call('GET', `${a.base}/orders?status=submitted`, a.operator);
    expect(queue.json<{ items: { id: string }[] }>().items.map((o) => o.id)).toContain(order.id);
    const confirmed = await call('POST', `${a.base}/orders/${order.id}/transitions`, a.operator, {
      key: key(),
      body: { action: 'confirm', expectedVersion: order.version },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json<{ status: string }>().status).toBe('confirmed');
    // A stale version loses (optimistic concurrency).
    const lost = await call('POST', `${a.base}/orders/${order.id}/transitions`, a.operator, {
      key: key(),
      body: { action: 'start', expectedVersion: order.version },
    });
    expect(lost.statusCode).toBe(409);

    const timeline = await call('GET', `${a.base}/orders/${order.id}/timeline`, a.customer);
    expect(timeline.json<{ items: { to: string }[] }>().items.map((c) => c.to)).toEqual(['submitted', 'confirmed']);
    const notes = await call('GET', `${a.base}/notifications/mine`, a.customer);
    expect(notes.json<{ items: { kind: string }[] }>().items.map((n) => n.kind)).toContain('order.status_changed');
  });

  it('refuses unauthenticated, unauthorized, cross-tenant and malformed requests', async () => {
    expect((await call('GET', `${a.base}/catalog/items`, null)).statusCode).toBe(401);
    // Authentication comes before request validation: no shape hints to anonymous callers.
    expect((await call('POST', `${a.base}/orders`, null, { key: key(), body: { bogus: true } })).statusCode).toBe(401);
    // A customer cannot manage the catalog or read the staff order queue.
    const create = await call('POST', `${a.base}/catalog/items`, a.customer, {
      key: key(),
      body: { sku: `X-${suffix()}`, kind: 'product', name: 'X', priceMinor: 1, currency: 'EUR' },
    });
    expect(create.statusCode).toBe(403);
    expect(errorOf(create).code).toBe('forbidden');
    expect((await call('GET', `${a.base}/orders`, a.customer)).statusCode).toBe(403);
    // Another organization's workspace and another organization's order look like nothing.
    expect((await call('GET', `${a.base}/catalog/items`, b.owner)).statusCode).toBe(404);
    const theirs = await call('POST', `${b.base}/catalog/items`, b.owner, {
      key: key(),
      body: { sku: `B-${suffix()}`, kind: 'product', name: 'Beta item', priceMinor: 100, currency: 'EUR' },
    });
    const theirItem = theirs.json<{ id: string }>().id;
    const cross = await call('POST', `${a.base}/orders`, a.customer, {
      key: key(),
      body: { lines: [{ catalogItemId: theirItem, quantity: 1 }] },
    });
    // Another workspace's catalog item is the same as a missing one.
    expect(cross.statusCode).toBe(404);
    expect((await call('GET', `${a.base}/orders/${randomUUID()}`, a.owner)).statusCode).toBe(404);
    // Writes need an Idempotency-Key; bodies and ids are validated.
    const noKey = await call('POST', `${a.base}/orders`, a.customer, { body: { lines: [] } });
    expect(errorOf(noKey).code).toBe('idempotency_key_required');
    const badBody = await call('POST', `${a.base}/orders`, a.customer, { key: key(), body: { lines: [] } });
    expect(badBody.statusCode).toBe(400);
    expect((await call('GET', `${a.base}/orders/not-a-uuid`, a.owner)).statusCode).toBe(400);
    // Authorization denials from module code are recorded as security events (F1 L4).
    const { rows } = await migrator.query<{ metadata: { reason?: string } }>(
      `SELECT metadata FROM app.security_events WHERE user_id = $1 AND event_type = 'authz.denied'`,
      [a.customer.userId],
    );
    expect(rows.some((r) => r.metadata.reason === 'permission_denied')).toBe(true);
  });

  it('refuses a module the workspace is not entitled to', async () => {
    const org = await newOrg('f3gamma');
    // Settings are configured while entitled, then the catalog module is withdrawn.
    await configure(org);
    enabled.set(org.workspaceId, new Set(ALL_MODULES.filter((m) => m !== 'mod.digital-catalogue')));
    const res = await call('POST', `${org.base}/catalog/items`, org.owner, {
      key: key(),
      body: { sku: `G-${suffix()}`, kind: 'product', name: 'Gamma', priceMinor: 1, currency: 'EUR' },
    });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).details?.reason).toBe('module_not_enabled');
  });
});

describe('Workflow B over HTTP: availability to booking', () => {
  it('books, reschedules and cancels an appointment; staff see it in the calendar', async () => {
    const service = await call('POST', `${a.base}/catalog/items`, a.owner, {
      key: key(),
      body: {
        sku: `CUT-${suffix()}`,
        kind: 'service',
        name: 'Haircut',
        priceMinor: 2500,
        currency: 'EUR',
        durationMinutes: 30,
      },
    });
    expect(service.statusCode).toBe(201);
    const serviceId = service.json<{ id: string }>().id;
    const resource = await call('POST', `${a.base}/booking/resources`, a.owner, {
      key: key(),
      body: { name: `Chair ${suffix()}`, kind: 'staff' },
    });
    expect(resource.statusCode).toBe(201);
    const resourceId = resource.json<{ id: string }>().id;
    expect(
      (await call('GET', `${a.base}/booking/resources`, a.customer)).json<{ items: { id: string }[] }>().items,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id: resourceId })]));

    const date = localDate(DEFAULT_SETTINGS.timeZone, 3);
    const query = `resourceId=${resourceId}&serviceId=${serviceId}&date=${date}`;
    const free = await call('GET', `${a.base}/booking/availability?${query}`, a.customer);
    expect(free.statusCode).toBe(200);
    const slots = free.json<{ items: { startsAt: string }[] }>().items;
    expect(slots.length).toBeGreaterThan(2);

    const booked = await call('POST', `${a.base}/booking/bookings`, a.customer, {
      key: key(),
      body: { resourceId, serviceId, startsAt: slots[0]?.startsAt },
    });
    expect(booked.statusCode).toBe(201);
    const booking = booked.json<{ id: string; version: number; status: string }>();
    expect(booking.status).toBe('confirmed');
    // The same slot cannot be booked twice.
    const twice = await call('POST', `${a.base}/booking/bookings`, a.customer, {
      key: key(),
      body: { resourceId, serviceId, startsAt: slots[0]?.startsAt },
    });
    expect(twice.statusCode).toBe(409);

    const target = slots[slots.length - 1]?.startsAt;
    const moved = await call('POST', `${a.base}/booking/bookings/${booking.id}/reschedule`, a.customer, {
      key: key(),
      body: { startsAt: target, expectedVersion: booking.version },
    });
    expect(moved.statusCode).toBe(200);
    const after = moved.json<{ version: number; startsAt: string }>();
    expect(after.startsAt).toBe(new Date(target ?? '').toISOString());

    const mine = await call('GET', `${a.base}/booking/bookings/mine`, a.customer);
    expect(mine.json<{ items: { id: string }[] }>().items.map((x) => x.id)).toContain(booking.id);
    const from = new Date(Date.now()).toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const calendar = await call('GET', `${a.base}/booking/calendar?from=${from}&to=${to}`, a.operator);
    expect(calendar.json<{ items: { id: string }[] }>().items.map((x) => x.id)).toContain(booking.id);

    const cancelled = await call('POST', `${a.base}/booking/bookings/${booking.id}/cancel`, a.customer, {
      key: key(),
      body: { expectedVersion: after.version, reason: 'Plans changed' },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json<{ status: string }>().status).toBe('cancelled');
  });

  it('refuses booking outside the caller’s permissions and workspace', async () => {
    // A customer cannot read the staff calendar or create resources.
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    expect((await call('GET', `${a.base}/booking/calendar?from=${from}&to=${to}`, a.customer)).statusCode).toBe(403);
    expect(
      (
        await call('POST', `${a.base}/booking/resources`, a.customer, {
          key: key(),
          body: { name: 'Mine', kind: 'room' },
        })
      ).statusCode,
    ).toBe(403);
    // Another organization's booking is not found; a malformed date is a validation error.
    expect((await call('GET', `${a.base}/booking/bookings/${randomUUID()}`, b.owner)).statusCode).toBe(404);
    const bad = await call(
      'GET',
      `${a.base}/booking/availability?resourceId=${randomUUID()}&serviceId=${randomUUID()}&date=tomorrow`,
      a.customer,
    );
    expect(bad.statusCode).toBe(400);
  });
});

describe('support access over HTTP', () => {
  it('may read module data but never write', async () => {
    const admin = await newUser('f3-support', { amr: ['pwd', 'mfa'] });
    await migrator.query(
      `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason) VALUES ($1, 'platform_admin', $2)`,
      [admin.userId, 'integration test fixture'],
    );
    const grant = await call('POST', '/v1/support/access', admin, {
      body: { workspaceId: a.workspaceId, reason: 'Customer ticket 4711: catalog looks empty', minutes: 30 },
    });
    expect(grant.statusCode).toBe(201);
    expect((await call('GET', `${a.base}/catalog/items`, admin)).statusCode).toBe(200);
    const write = await call('POST', `${a.base}/catalog/items`, admin, {
      key: key(),
      body: { sku: `S-${suffix()}`, kind: 'product', name: 'Support item', priceMinor: 1, currency: 'EUR' },
    });
    expect(write.statusCode).toBe(403);
  });
});

/**
 * Every module read, not only the commands, goes through the entitlement gate (review finding R1):
 * a workspace that is not entitled, or whose module was disabled, gets module_not_enabled before any
 * lookup, so a disabled module neither serves data nor reveals which ids exist. Operations settings
 * and own notifications belong to the workspace kernel, not to a catalog module, and stay available.
 */
const readRoutes = (base: string) => {
  const day = new Date(Date.now() + 86_400_000);
  const from = new Date(day.getTime() - 3_600_000).toISOString();
  const to = new Date(day.getTime() + 3_600_000).toISOString();
  const id = randomUUID();
  return {
    staff: [
      `${base}/catalog/items`,
      `${base}/customers/`,
      `${base}/orders/`,
      `${base}/orders/${id}`,
      `${base}/orders/${id}/timeline`,
      `${base}/booking/resources`,
      `${base}/booking/availability?resourceId=${id}&serviceId=${randomUUID()}&date=${localDate('UTC', 1)}`,
      `${base}/booking/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      `${base}/booking/bookings/${id}`,
    ],
    customer: [`${base}/customers/me`, `${base}/orders/mine`, `${base}/booking/bookings/mine`],
  };
};

describe('module reads behind the entitlement gate (R1)', () => {
  it('refuses every module read in a workspace that is not entitled, and after a module is disabled', async () => {
    const c = await newOrg('f3gate');
    const routes = readRoutes(c.base);
    for (const [user, urls] of [
      [c.owner, routes.staff],
      [c.customer, routes.customer],
    ] as const) {
      for (const url of urls) {
        const res = await call('GET', url, user);
        expect(res.statusCode, url).toBe(403);
        expect(errorOf(res).details?.reason, url).toBe('module_not_enabled');
      }
    }
    // Entitled: the reads answer. Disabled again: they refuse again (disable stops execution).
    enabled.set(c.workspaceId, new Set(ALL_MODULES));
    expect((await call('GET', `${c.base}/orders/`, c.owner)).statusCode).toBe(200);
    expect((await call('GET', `${c.base}/customers/me`, c.customer)).statusCode).toBe(200);
    enabled.set(c.workspaceId, new Set(ALL_MODULES.filter((m) => m !== 'mod.orders')));
    const disabled = await call('GET', `${c.base}/orders/`, c.owner);
    expect(disabled.statusCode).toBe(403);
    expect(errorOf(disabled).details?.reason).toBe('module_not_enabled');
    expect((await call('GET', `${c.base}/customers/me`, c.customer)).statusCode).toBe(200);
  });

  it('keeps the workspace kernel routes available without a module: own notifications and settings', async () => {
    const c = await newOrg('f3kernel');
    expect((await call('GET', `${c.base}/notifications/mine`, c.customer)).statusCode).toBe(200);
    const settings = await call('PUT', `${c.base}/operations/settings`, c.owner, {
      key: key(),
      body: DEFAULT_SETTINGS,
    });
    expect(settings.statusCode).toBe(200);
    expect((await call('GET', `${c.base}/operations/settings`, c.owner)).statusCode).toBe(200);
  });
});

describe('the routes server.ts mounts: F3 behind the F2 production entitlement gate', () => {
  it('refuses a module that has no active installation under an active plan', async () => {
    const prod = await buildApp({
      config: loadApiConfig({
        APP_ENV: 'test',
        NODE_ENV: 'test',
        DATABASE_URL: requireEnv('DATABASE_URL'),
        API_PUBLIC_ORIGIN: API_ORIGIN,
        WEB_ORIGIN,
        OIDC_ISSUER: ISSUER,
        OIDC_CLIENT_ID: 'f3-http-test',
      }),
      pool: runtimePool,
      logger: false,
      modules: productionBusinessModules(),
      oidc: createOidcLogin({
        issuer: new URL(ISSUER),
        clientId: 'f3-http-test',
        redirectUri: `${API_ORIGIN}/cb`,
        allowInsecure: false,
      }),
    });
    try {
      // Workspace "a" works under the test gate above, but has no installation in the module engine:
      // every module read refuses, not only the catalog (R1).
      const routes = readRoutes(a.base);
      for (const [user, urls] of [
        [a.owner, routes.staff],
        [a.customer, routes.customer],
      ] as const) {
        for (const url of urls) {
          const res = await prod.inject({
            method: 'GET',
            url,
            headers: { cookie: user.cookie },
            remoteAddress: user.ip,
          });
          expect(res.statusCode, url).toBe(403);
          expect(errorOf(res).details?.reason, url).toBe('module_not_enabled');
        }
      }
    } finally {
      await prod.close();
    }
  });
});
