// The F1 HTTP API (apps/api) against a real, migrated PostgreSQL as app_runtime, and the real OIDC
// code flow against the loopback dev IdP (apps/dev-idp). Every route has a positive test and an
// unauthenticated, unauthorized or cross-tenant twin. Fails, never skips, without PostgreSQL.
import { randomUUID } from 'node:crypto';
import { buildApp, createOidcLogin, loadApiConfig, type ApiConfig, type ModuleRegistration } from '@saas/api';
import { recordAudit } from '@saas/audit';
import { createPool, withContext, type Tx } from '@saas/db';
import { startDevIdp, type DevIdp } from '@saas/dev-idp';
import { createSession, csrfTokenFor, provisionUser, type VerifiedLogin } from '@saas/identity';
import { EXAMPLE_MANIFEST, EXAMPLE_TEMPLATE } from '@saas/module-sdk';
import { syncRegistry, TAXONOMY_ROOTS } from '@saas/modules';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).`);
  return value;
}

const runtime = createPool(requireEnv('DATABASE_URL'), { max: 6, applicationName: 'test-api' });
const migrator = new pg.Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 1 });

const API_ORIGIN = 'http://127.0.0.1:39001';
const WEB_ORIGIN = 'http://127.0.0.1:39002';
const CLIENT_ID = 'saas-api-test';
const NO_AUTH_TIME_CLIENT = 'saas-api-test-no-auth-time';
const ISSUER = 'https://idp.api-test.invalid';
const suffix = () => randomUUID().slice(0, 8);

let idp: DevIdp;
let config: ApiConfig;
let app: FastifyInstance;

function configFor(issuer: string): ApiConfig {
  return loadApiConfig({
    APP_ENV: 'test',
    NODE_ENV: 'test',
    DATABASE_URL: requireEnv('DATABASE_URL'),
    API_PUBLIC_ORIGIN: API_ORIGIN,
    WEB_ORIGIN,
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: CLIENT_ID,
  });
}

/**
 * A stand-in business module that uses only the module host: one read and one idempotent write
 * that records an audit event, so the tests can show modules inherit auth, tenancy and receipts.
 */
const probeModule: ModuleRegistration = {
  name: 'probe',
  routes: async (scope, host) => {
    scope.get('/whoami', async (request, reply) => {
      const actor = await host.read(request, (_tx, actor) => Promise.resolve(actor));
      return reply.send({ workspaceId: actor.workspaceId, role: actor.role });
    });
    // A buggy module that writes inside a read: support access must still not write (finding N1).
    scope.get('/write-in-read', async (request, reply) => {
      await host.read(request, (tx, actor) =>
        recordAudit(tx, {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          actorType: actor.kind === 'support' ? 'support' : 'user',
          actorId: actor.userId,
          action: 'probe.wrote_in_read',
          outcome: 'success',
          correlationId: request.id,
        }),
      );
      return reply.send({ wrote: true });
    });
    scope.post('/ping', async (request, reply) => {
      const result = await host.command(request, 'ping', request.body, async (tx, actor) => {
        await recordAudit(tx, {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          actorType: 'user',
          actorId: actor.userId,
          action: 'probe.pinged',
          outcome: 'success',
          correlationId: request.id,
        });
        return { status: 201, body: { pinged: true } };
      });
      return reply.code(result.status).header('idempotent-replayed', String(result.replayed)).send(result.body);
    });
    return Promise.resolve();
  },
};

async function newApp(clientId = CLIENT_ID): Promise<FastifyInstance> {
  return buildApp({
    config,
    pool: runtime,
    logger: false,
    modules: [probeModule],
    oidc: createOidcLogin({
      issuer: new URL(config.OIDC_ISSUER),
      clientId,
      redirectUri: `${API_ORIGIN}/v1/auth/callback`,
      allowInsecure: true,
    }),
  });
}

// Users and sessions ------------------------------------------------------------------------------

interface User {
  userId: string;
  email: string;
  cookie: string;
  csrf: string;
  /** Each test user is its own client, as for real users; per-client rate limits stay in force. */
  ip: string;
}

let clients = 0;
const nextClientIp = (): string => {
  clients += 1;
  return `10.${(clients >> 16) & 255}.${(clients >> 8) & 255}.${clients & 255}`;
};

function login(subject: string, email: string, overrides: Partial<VerifiedLogin> = {}): VerifiedLogin {
  return {
    issuer: ISSUER,
    subject,
    email,
    emailVerified: true,
    name: subject,
    authTime: new Date(),
    acr: null,
    amr: ['pwd'],
    ...overrides,
  };
}

/** A signed-in user: provisioned through identity, with a real session token in the cookie. */
async function newUser(label: string, overrides: Partial<VerifiedLogin> = {}): Promise<User> {
  const email = `${label}-${suffix()}@example.test`;
  const l = login(`${label}-${randomUUID()}`, email, overrides);
  const result = await provisionUser(runtime, l, `test-${randomUUID()}`);
  if (!result.ok) throw new Error('provisioning failed');
  return { userId: result.userId, email, ip: nextClientIp(), ...(await sessionFor(result.userId, l)) };
}

async function sessionFor(userId: string, l: VerifiedLogin): Promise<{ cookie: string; csrf: string }> {
  const s = await createSession(runtime, { userId, login: l });
  return { cookie: `session=${s.token}`, csrf: csrfTokenFor(s.token) };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** Inject a request as `user` (cookie + CSRF token + same-origin Origin), like the web app would. */
function call(
  method: Method,
  url: string,
  user: User | null,
  options: { body?: unknown; key?: string; headers?: Record<string, string>; target?: FastifyInstance } = {},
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
  const request: InjectOptions = {
    method,
    url,
    headers: { ...headers, ...options.headers },
    ...(user ? { remoteAddress: user.ip } : {}),
  };
  if (options.body !== undefined) request.payload = options.body as NonNullable<InjectOptions['payload']>;
  return (options.target ?? app).inject(request);
}

function errorOf(res: LightMyRequestResponse): { code: string; correlationId: string; details?: unknown } {
  return res.json<{ error: { code: string; correlationId: string; details?: unknown } }>().error;
}

const key = () => `key-${randomUUID()}`;

/** Read rows as the org's owner through RLS (the migrator is subject to forced RLS too). */
function asWorkspace<T>(org: { tenantId: string; workspaceId: string; owner: User }, fn: (tx: Tx) => Promise<T>) {
  return withContext(runtime, { tenantId: org.tenantId, workspaceId: org.workspaceId, userId: org.owner.userId }, fn);
}

interface Org {
  tenantId: string;
  workspaceId: string;
  owner: User;
}

async function newOrg(label: string): Promise<Org> {
  const owner = await newUser(`${label}-owner`);
  const s = suffix();
  const res = await call('POST', '/v1/organizations', owner, {
    body: {
      tenantName: `${label} Ltd`,
      tenantSlug: `${label}-${s}`,
      workspaceName: `${label} HQ`,
      workspaceSlug: `hq-${s}`,
    },
  });
  expect(res.statusCode).toBe(201);
  return { ...res.json<{ tenantId: string; workspaceId: string }>(), owner };
}

async function invite(org: Org, inviter: User, email: string, role: string): Promise<string> {
  const res = await call('POST', `/v1/workspaces/${org.workspaceId}/invitations`, inviter, {
    key: key(),
    body: { email, role },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ token: string }>().token;
}

async function addMember(org: Org, label: string, role: string): Promise<User> {
  const user = await newUser(label);
  const token = await invite(org, org.owner, user.email, role);
  const res = await call('POST', '/v1/invitations/accept', user, { body: { token } });
  expect(res.statusCode).toBe(200);
  return user;
}

let a: Org;
let b: Org;

beforeAll(async () => {
  idp = await startDevIdp({
    clients: [
      { clientId: CLIENT_ID, redirectUris: [`${API_ORIGIN}/v1/auth/callback`] },
      // Emulates an IdP that omits auth_time (review finding L2).
      { clientId: NO_AUTH_TIME_CLIENT, redirectUris: [`${API_ORIGIN}/v1/auth/callback`], requireAuthTime: false },
    ],
    accounts: [{ id: `dev-${suffix()}`, email: `dev-${suffix()}@example.test`, name: 'Dev User' }],
  });
  config = configFor(idp.issuer);
  app = await newApp();
  a = await newOrg('alpha');
  b = await newOrg('beta');
});

afterAll(async () => {
  await app.close();
  await idp.close();
  await runtime.end();
  await migrator.end();
});

// Platform ----------------------------------------------------------------------------------------

describe('platform behavior', () => {
  it('serves health and readiness without a session', async () => {
    const health = await call('GET', '/healthz', null);
    expect(health.json()).toEqual({ status: 'ok' });
    // English is the only application language (Amendment V2.2).
    expect(health.headers['content-language']).toBe('en');
    expect((await call('GET', '/readyz', null)).statusCode).toBe(200);
  });

  it('uses one error shape with a correlation id, echoing only well-formed ids', async () => {
    const res = await call('GET', '/v1/nope', null, { headers: { 'x-correlation-id': 'client-trace-0001' } });
    expect(res.statusCode).toBe(404);
    expect(res.headers['x-correlation-id']).toBe('client-trace-0001');
    expect(errorOf(res)).toEqual({
      code: 'not_found',
      message: 'Route not found.',
      correlationId: 'client-trace-0001',
    });
    const bad = await call('GET', '/v1/nope', null, { headers: { 'x-correlation-id': 'x\r\ninjected' } });
    expect(bad.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sets no-store and hardening headers on every response', async () => {
    const res = await call('GET', '/v1/me', a.owner);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('rejects oversized bodies and non-JSON media types before any handler', async () => {
    const big = await call('POST', '/v1/organizations', a.owner, { body: { tenantName: 'x'.repeat(20_000) } });
    expect(big.statusCode).toBe(413);
    expect(errorOf(big).code).toBe('payload_too_large');
    const text = await call('POST', '/v1/organizations', a.owner, {
      body: 'tenantName=x',
      headers: { 'content-type': 'text/plain' },
    });
    expect(text.statusCode).toBe(415);
  });
});

// Authentication ----------------------------------------------------------------------------------

describe('authentication and sessions', () => {
  it('requires a valid session cookie; identity never comes from headers', async () => {
    expect(errorOf(await call('GET', '/v1/me', null)).code).toBe('unauthenticated');
    const forged = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie: 'session=not-a-token', 'x-user-id': a.owner.userId },
    });
    expect(forged.statusCode).toBe(401);
    const me = await call('GET', '/v1/me', a.owner);
    expect(me.statusCode).toBe(200);
    const body = me.json<{ user: { id: string }; csrfToken: string; session: { mfa: boolean } }>();
    expect(body.user.id).toBe(a.owner.userId);
    expect(body.csrfToken).toBe(a.owner.csrf);
    expect(body.session.mfa).toBe(false);
  });

  it('enforces CSRF token, Origin and Fetch Metadata on state-changing requests', async () => {
    const body = { tenantName: 'X', tenantSlug: `x-${suffix()}`, workspaceName: 'X', workspaceSlug: `x-${suffix()}` };
    const noToken = await call('POST', '/v1/organizations', a.owner, { body, headers: { 'x-csrf-token': '' } });
    expect(errorOf(noToken).code).toBe('csrf_failed');
    const otherToken = await call('POST', '/v1/organizations', a.owner, {
      body,
      headers: { 'x-csrf-token': b.owner.csrf },
    });
    expect(otherToken.statusCode).toBe(403);
    const foreignOrigin = await call('POST', '/v1/organizations', a.owner, {
      body,
      headers: { origin: 'https://evil.example' },
    });
    expect(errorOf(foreignOrigin).code).toBe('csrf_failed');
    const crossSite = await call('POST', '/v1/organizations', a.owner, {
      body,
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.statusCode).toBe(403);
    // None of the refused attempts created anything.
    const mine = (await call('GET', '/v1/workspaces', a.owner)).json<{ items: unknown[] }>();
    expect(mine.items).toHaveLength(1);
  });

  it('logout revokes the session; revoke-all ends every session of the user', async () => {
    const user = await newUser('sessions');
    const l = login(`second-${randomUUID()}`, user.email);
    const second = { ...user, ...(await sessionFor(user.userId, l)) };
    const out = await call('POST', '/v1/auth/logout', user);
    expect(out.statusCode).toBe(204);
    expect(out.headers['set-cookie']).toContain('session=;');
    expect((await call('GET', '/v1/me', user)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', second)).statusCode).toBe(200);
    const third = { ...user, ...(await sessionFor(user.userId, l)) };
    const all = await call('POST', '/v1/auth/sessions/revoke-all', third);
    expect(all.json()).toEqual({ revoked: 2 });
    expect((await call('GET', '/v1/me', second)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', third)).statusCode).toBe(401);
  });

  it('completes the OIDC code flow with PKCE, state and nonce against the dev IdP', async () => {
    const begin = await call('GET', '/v1/auth/login', null);
    expect(begin.statusCode).toBe(302);
    const authorize = new URL(String(begin.headers.location));
    expect(authorize.origin).toBe(idp.issuer);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('state')).toBeTruthy();
    expect(authorize.searchParams.get('nonce')).toBeTruthy();
    const loginCookie = String(begin.headers['set-cookie']).split(';')[0] ?? '';
    expect(loginCookie).toMatch(/^login=/);

    const callback = await signInAtDevIdp(authorize);
    // Without the browser's login cookie the callback is refused (state is bound to the browser).
    const noCookie = await app.inject({ method: 'GET', url: callback.pathname + callback.search });
    expect(errorOf(noCookie).code).toBe('login_failed');

    const done = await app.inject({
      method: 'GET',
      url: callback.pathname + callback.search,
      headers: { cookie: loginCookie },
    });
    expect(done.statusCode).toBe(303);
    expect(done.headers.location).toBe(`${WEB_ORIGIN}/`);
    const setCookies = ([] as string[]).concat(done.headers['set-cookie'] ?? []);
    const session = setCookies.find((c) => c.startsWith('session='));
    expect(session).toContain('HttpOnly');
    expect(session).toContain('SameSite=Lax');
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { cookie: session?.split(';')[0] ?? '' } });
    expect(me.statusCode).toBe(200);
    expect(me.json<{ user: { emailVerified: boolean } }>().user.emailVerified).toBe(true);

    // The authorization code is single-use.
    const replay = await app.inject({
      method: 'GET',
      url: callback.pathname + callback.search,
      headers: { cookie: loginCookie },
    });
    expect(errorOf(replay).code).toBe('login_failed');
  });

  it('refuses a callback whose state does not match the browser transaction', async () => {
    const first = await call('GET', '/v1/auth/login', null);
    const second = await call('GET', '/v1/auth/login', null);
    const callback = await signInAtDevIdp(new URL(String(first.headers.location)));
    const otherCookie = String(second.headers['set-cookie']).split(';')[0] ?? '';
    const res = await app.inject({
      method: 'GET',
      url: callback.pathname + callback.search,
      headers: { cookie: otherCookie },
    });
    expect(errorOf(res).code).toBe('login_failed');
  });

  it('refuses an ID token without auth_time, so SSO reuse never looks like a fresh login', async () => {
    const strict = await newApp(NO_AUTH_TIME_CLIENT);
    try {
      const begin = await strict.inject({ method: 'GET', url: '/v1/auth/login' });
      expect(begin.statusCode).toBe(302);
      const loginCookie = String(begin.headers['set-cookie']).split(';')[0] ?? '';
      const callback = await signInAtDevIdp(new URL(String(begin.headers.location)));
      const res = await strict.inject({
        method: 'GET',
        url: callback.pathname + callback.search,
        headers: { cookie: loginCookie },
      });
      expect(errorOf(res).code).toBe('login_failed');
    } finally {
      await strict.close();
    }
  });

  it('rate-limits the login endpoints per client', async () => {
    const limited = await newApp();
    try {
      const codes: number[] = [];
      for (let i = 0; i < 22; i += 1) {
        codes.push(
          (await limited.inject({ method: 'GET', url: '/v1/auth/login', remoteAddress: '203.0.113.7' })).statusCode,
        );
      }
      expect(codes.slice(0, 20).every((c) => c === 302)).toBe(true);
      const last = await limited.inject({ method: 'GET', url: '/v1/auth/login', remoteAddress: '203.0.113.7' });
      expect(last.statusCode).toBe(429);
      expect(errorOf(last).code).toBe('rate_limited');
      const other = await limited.inject({ method: 'GET', url: '/v1/auth/login', remoteAddress: '203.0.113.8' });
      expect(other.statusCode).toBe(302);
    } finally {
      await limited.close();
    }
  });
});

/** Follow the dev IdP's redirects with a cookie jar and pick its first account; return the API callback URL. */
async function signInAtDevIdp(authorize: URL): Promise<URL> {
  const jar = new Map<string, string>();
  const remember = (res: Response): void => {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const eq = pair?.indexOf('=') ?? -1;
      if (pair && eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  };
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  let url = authorize;
  for (let hop = 0; hop < 10; hop += 1) {
    if (url.origin === API_ORIGIN) return url;
    let res = await fetch(url, { redirect: 'manual', headers: { cookie: cookieHeader() } });
    remember(res);
    if (res.status === 200 && url.pathname.startsWith('/interaction/')) {
      const html = await res.text();
      const action = /action="([^"]+)"/.exec(html)?.[1];
      const account = /name="account" value="([^"]+)"/.exec(html)?.[1];
      if (!action || !account) throw new Error('dev IdP page without a form');
      res = await fetch(new URL(action, url), {
        method: 'POST',
        redirect: 'manual',
        headers: { cookie: cookieHeader(), 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ account }).toString(),
      });
      remember(res);
    }
    const location = res.headers.get('location');
    if (!location) throw new Error(`dev IdP stopped at ${res.status} without a redirect`);
    url = new URL(location, url);
  }
  throw new Error('too many redirects');
}

// Organizations and workspaces --------------------------------------------------------------------

describe('organizations and workspaces', () => {
  it('lists only the caller’s workspaces', async () => {
    const res = await call('GET', '/v1/workspaces', a.owner);
    const items = res.json<{ items: { workspaceId: string; role: string }[] }>().items;
    expect(items).toEqual([expect.objectContaining({ workspaceId: a.workspaceId, role: 'owner' })]);
  });

  it('validates input strictly and maps duplicate slugs to 409', async () => {
    const s = suffix();
    const body = { tenantName: 'Dup', tenantSlug: `dup-${s}`, workspaceName: 'Dup', workspaceSlug: `dup-${s}` };
    const first = await call('POST', '/v1/organizations', a.owner, { body });
    expect(first.statusCode).toBe(201);
    // A repeat by the same caller returns its organization (review S3); anyone else gets 409.
    const repeat = await call('POST', '/v1/organizations', a.owner, { body });
    expect(repeat.statusCode).toBe(201);
    expect(repeat.json()).toEqual(first.json());
    const again = await call('POST', '/v1/organizations', b.owner, { body });
    expect(again.statusCode).toBe(409);
    expect(errorOf(again).details).toEqual({ reason: 'slug_taken' });
    const extra = await call('POST', '/v1/organizations', a.owner, { body: { ...body, tenantId: b.tenantId } });
    expect(errorOf(extra).code).toBe('validation_failed');
    const badSlug = await call('POST', '/v1/organizations', a.owner, { body: { ...body, tenantSlug: 'Bad Slug' } });
    expect(badSlug.statusCode).toBe(400);
  });

  it('requires a verified e-mail to create an organization', async () => {
    const unverified = await newUser('unverified', { emailVerified: false });
    const s = suffix();
    const res = await call('POST', '/v1/organizations', unverified, {
      body: { tenantName: 'U', tenantSlug: `u-${s}`, workspaceName: 'U', workspaceSlug: `u-${s}` },
    });
    expect(errorOf(res).code).toBe('forbidden');
  });

  it('returns a foreign workspace exactly like a missing one (no existence oracle)', async () => {
    const own = await call('GET', `/v1/workspaces/${a.workspaceId}`, a.owner);
    expect(own.json()).toMatchObject({ workspaceId: a.workspaceId, access: { kind: 'member', role: 'owner' } });
    const foreign = await call('GET', `/v1/workspaces/${b.workspaceId}`, a.owner);
    const missing = await call('GET', `/v1/workspaces/${randomUUID()}`, a.owner);
    expect(foreign.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect({ ...errorOf(foreign), correlationId: '' }).toEqual({ ...errorOf(missing), correlationId: '' });
    expect((await call('GET', '/v1/workspaces/not-a-uuid', a.owner)).statusCode).toBe(400);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}`, null)).statusCode).toBe(401);
  });
});

// Members and invitations -------------------------------------------------------------------------

describe('members and invitations', () => {
  it('paginates members with a bounded page size and validated cursor', async () => {
    await addMember(a, 'pager', 'operator');
    const first = await call('GET', `/v1/workspaces/${a.workspaceId}/members?limit=1`, a.owner);
    const page = first.json<{ items: { userId: string }[]; nextCursor: string | null }>();
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();
    const next = await call(
      'GET',
      `/v1/workspaces/${a.workspaceId}/members?limit=1&cursor=${encodeURIComponent(page.nextCursor ?? '')}`,
      a.owner,
    );
    expect(next.json<{ items: { userId: string }[] }>().items[0]?.userId).not.toBe(page.items[0]?.userId);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}/members?limit=101`, a.owner)).statusCode).toBe(400);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}/members?cursor=garbage`, a.owner)).statusCode).toBe(400);
    expect((await call('GET', `/v1/workspaces/${b.workspaceId}/members`, a.owner)).statusCode).toBe(404);
  });

  it('creates invitations idempotently; the token is shown once and never replayed', async () => {
    const url = `/v1/workspaces/${a.workspaceId}/invitations`;
    const body = { email: `idem-${suffix()}@example.test`, role: 'operator' };
    expect(errorOf(await call('POST', url, a.owner, { body })).code).toBe('idempotency_key_required');
    expect((await call('POST', url, a.owner, { body, key: 'short' })).statusCode).toBe(400);
    const k = key();
    const first = await call('POST', url, a.owner, { body, key: k });
    expect(first.statusCode).toBe(201);
    expect(first.headers['idempotent-replayed']).toBe('false');
    const created = first.json<{ invitationId: string; token?: string }>();
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const replay = await call('POST', url, a.owner, { body, key: k });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual({ invitationId: created.invitationId, expiresAt: expect.any(String) as string });
    const conflict = await call('POST', url, a.owner, { body: { ...body, role: 'customer' }, key: k });
    expect(errorOf(conflict).code).toBe('idempotency_conflict');
    // The stored receipt does not contain the token.
    const receipts = await asWorkspace(a, (tx) =>
      tx.query<{ response_body: unknown }>(
        `SELECT response_body FROM app.action_receipts WHERE workspace_id = $1 AND idempotency_key = $2`,
        [a.workspaceId, k],
      ),
    );
    expect(receipts.rowCount).toBe(1);
    expect(JSON.stringify(receipts.rows)).not.toContain(created.token ?? 'missing');
  });

  it('runs concurrent duplicates of one key once', async () => {
    const url = `/v1/workspaces/${a.workspaceId}/invitations`;
    const body = { email: `race-${suffix()}@example.test`, role: 'operator' };
    const k = key();
    const results = await Promise.all([1, 2, 3].map(() => call('POST', url, a.owner, { body, key: k })));
    expect(results.map((r) => r.statusCode)).toEqual([201, 201, 201]);
    expect(new Set(results.map((r) => r.json<{ invitationId: string }>().invitationId)).size).toBe(1);
    expect(results.filter((r) => r.headers['idempotent-replayed'] === 'false')).toHaveLength(1);
    const count = await asWorkspace(a, (tx) =>
      tx.query(`SELECT 1 FROM app.invitations WHERE workspace_id = $1 AND email = $2`, [a.workspaceId, body.email]),
    );
    expect(count.rowCount).toBe(1);
  });

  it('denies invitations to operators, across tenants and above the inviter’s rank', async () => {
    const operator = await addMember(a, 'inv-op', 'operator');
    const body = { email: `x-${suffix()}@example.test`, role: 'customer' };
    const byOperator = await call('POST', `/v1/workspaces/${a.workspaceId}/invitations`, operator, {
      body,
      key: key(),
    });
    expect(errorOf(byOperator).code).toBe('forbidden');
    const crossTenant = await call('POST', `/v1/workspaces/${b.workspaceId}/invitations`, a.owner, {
      body,
      key: key(),
    });
    expect(crossTenant.statusCode).toBe(404);
    const manager = await addMember(a, 'inv-mgr', 'manager');
    const escalate = await call('POST', `/v1/workspaces/${a.workspaceId}/invitations`, manager, {
      body: { email: `y-${suffix()}@example.test`, role: 'owner' },
      key: key(),
    });
    expect(escalate.statusCode).toBe(403);
  });

  it('accepts only for the invited verified e-mail, once', async () => {
    const invitee = await newUser('invitee');
    const stranger = await newUser('stranger');
    const token = await invite(a, a.owner, invitee.email, 'shift_lead');
    const wrong = await call('POST', '/v1/invitations/accept', stranger, { body: { token } });
    expect(errorOf(wrong).details).toEqual({ reason: 'email_mismatch' });
    const ok = await call('POST', '/v1/invitations/accept', invitee, { body: { token } });
    expect(ok.json()).toEqual({ tenantId: a.tenantId, workspaceId: a.workspaceId, role: 'shift_lead' });
    expect((await call('POST', '/v1/invitations/accept', invitee, { body: { token } })).statusCode).toBe(409);
    expect(
      (await call('POST', '/v1/invitations/accept', invitee, { body: { token: 'x'.repeat(43) } })).statusCode,
    ).toBe(404);
  });

  it('revokes invitations within the workspace only', async () => {
    const res = await call('POST', `/v1/workspaces/${a.workspaceId}/invitations`, a.owner, {
      key: key(),
      body: { email: `rev-${suffix()}@example.test`, role: 'operator' },
    });
    const { invitationId } = res.json<{ invitationId: string }>();
    const foreign = await call('DELETE', `/v1/workspaces/${b.workspaceId}/invitations/${invitationId}`, b.owner, {
      key: key(),
    });
    expect(foreign.statusCode).toBe(404);
    const url = `/v1/workspaces/${a.workspaceId}/invitations/${invitationId}`;
    expect((await call('DELETE', url, a.owner, { key: key() })).statusCode).toBe(200);
    const again = await call('DELETE', url, a.owner, { key: key() });
    expect(errorOf(again).details).toEqual({ reason: 'invitation_closed' });
  });

  it('lists open invitations to members.read holders only, without tokens', async () => {
    const email = `listed-${suffix()}@example.test`;
    await invite(a, a.owner, email, 'customer');
    const page = await call('GET', `/v1/workspaces/${a.workspaceId}/invitations?limit=100`, a.owner);
    expect(page.statusCode).toBe(200);
    const items = page.json<{ items: { email: string; role: string; invitedBy: string }[] }>().items;
    expect(items.find((i) => i.email === email)).toMatchObject({ role: 'customer', invitedBy: a.owner.userId });
    expect(page.body).not.toContain('token');
    const customer = await addMember(a, 'inv-cust', 'customer');
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}/invitations`, customer)).statusCode).toBe(403);
    expect((await call('GET', `/v1/workspaces/${b.workspaceId}/invitations`, a.owner)).statusCode).toBe(404);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}/invitations`, null)).statusCode).toBe(401);
  });

  it('an invitation dies with its inviter’s authority (review finding M1)', async () => {
    const org = await newOrg('m1');
    const rogue = await addMember(org, 'rogue', 'owner');
    // Deactivation revokes the open invitations the member created.
    const toSelf = await newUser('rogue-alt');
    const token = await invite(org, rogue, toSelf.email, 'owner');
    const deactivated = await call(
      'POST',
      `/v1/workspaces/${org.workspaceId}/members/${rogue.userId}/deactivate`,
      org.owner,
      {
        key: key(),
      },
    );
    expect(deactivated.statusCode).toBe(200);
    const accept = await call('POST', '/v1/invitations/accept', toSelf, { body: { token } });
    expect(errorOf(accept)).toMatchObject({ code: 'conflict', details: { reason: 'invitation_closed' } });
    expect((await call('GET', `/v1/workspaces/${org.workspaceId}`, toSelf)).statusCode).toBe(404);

    // Demotion revokes only what the new role can no longer grant: a demoted owner keeps
    // invitations a manager may still send.
    const second = await addMember(org, 'second-owner', 'owner');
    const ownerInvitee = await newUser('owner-invitee');
    const leadInvitee = await newUser('lead-invitee');
    const ownerToken = await invite(org, second, ownerInvitee.email, 'owner');
    const leadToken = await invite(org, second, leadInvitee.email, 'shift_lead');
    const demoted = await call('PUT', `/v1/workspaces/${org.workspaceId}/members/${second.userId}/role`, org.owner, {
      key: key(),
      body: { role: 'manager' },
    });
    expect(demoted.statusCode).toBe(200);
    const high = await call('POST', '/v1/invitations/accept', ownerInvitee, { body: { token: ownerToken } });
    expect(errorOf(high)).toMatchObject({ details: { reason: 'invitation_closed' } });
    expect((await call('POST', '/v1/invitations/accept', leadInvitee, { body: { token: leadToken } })).statusCode).toBe(
      200,
    );

    // A role without members.invite keeps no invitations at all.
    const manager = await addMember(org, 'to-lead', 'manager');
    const custInvitee = await newUser('cust-invitee');
    const custToken = await invite(org, manager, custInvitee.email, 'customer');
    await call('PUT', `/v1/workspaces/${org.workspaceId}/members/${manager.userId}/role`, org.owner, {
      key: key(),
      body: { role: 'shift_lead' },
    });
    const cust = await call('POST', '/v1/invitations/accept', custInvitee, { body: { token: custToken } });
    expect(errorOf(cust)).toMatchObject({ details: { reason: 'invitation_closed' } });
  });

  it('nobody joins a suspended workspace through an open invitation', async () => {
    const org = await newOrg('susp-inv');
    const invitee = await newUser('susp-invitee');
    const token = await invite(org, org.owner, invitee.email, 'operator');
    await asWorkspace(org, (tx) =>
      tx.query(`UPDATE app.workspaces SET status = 'suspended' WHERE id = $1`, [org.workspaceId]),
    );
    const accept = await call('POST', '/v1/invitations/accept', invitee, { body: { token } });
    expect(errorOf(accept)).toMatchObject({ details: { reason: 'invitation_closed' } });
  });

  it('accept re-checks the inviter even when the invitation row was left open', async () => {
    const org = await newOrg('m1b');
    const inviter = await addMember(org, 'inviter', 'manager');
    const invitee = await newUser('m1b-invitee');
    const token = await invite(org, inviter, invitee.email, 'operator');
    // Simulate a path that removed the inviter without touching invitations (defense in depth):
    // revoke the role binding directly as the workspace's own runtime context.
    await asWorkspace(org, (tx) =>
      tx.query(
        `UPDATE app.role_bindings SET revoked_at = now(), revoked_by = $3
          WHERE workspace_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
        [org.workspaceId, inviter.userId, org.owner.userId],
      ),
    );
    const accept = await call('POST', '/v1/invitations/accept', invitee, { body: { token } });
    expect(errorOf(accept)).toMatchObject({ details: { reason: 'invitation_closed' } });
    const open = await asWorkspace(org, (tx) =>
      tx.query<{ revoked_at: Date | null }>(
        `SELECT revoked_at FROM app.invitations WHERE workspace_id = $1 AND accepted_at IS NULL`,
        [org.workspaceId],
      ),
    );
    expect(open.rows.filter((r) => r.revoked_at !== null)).toHaveLength(1);
  });

  it('changes roles within rank, refuses IDOR through another workspace', async () => {
    const member = await addMember(a, 'role', 'operator');
    const url = `/v1/workspaces/${a.workspaceId}/members/${member.userId}/role`;
    expect((await call('PUT', url, a.owner, { key: key(), body: { role: 'shift_lead' } })).statusCode).toBe(200);
    expect((await call('PUT', url, member, { key: key(), body: { role: 'owner' } })).statusCode).toBe(403);
    // Beta's owner names Alpha's member under Beta's workspace: the member does not exist there.
    const idor = await call('PUT', `/v1/workspaces/${b.workspaceId}/members/${member.userId}/role`, b.owner, {
      key: key(),
      body: { role: 'customer' },
    });
    expect(idor.statusCode).toBe(404);
    const roles = (await call('GET', `/v1/workspaces/${a.workspaceId}/members?limit=100`, a.owner)).json<{
      items: { userId: string; role: string }[];
    }>();
    expect(roles.items.find((m) => m.userId === member.userId)?.role).toBe('shift_lead');
    const lastOwner = await call('PUT', `/v1/workspaces/${a.workspaceId}/members/${a.owner.userId}/role`, a.owner, {
      key: key(),
      body: { role: 'manager' },
    });
    expect(lastOwner.statusCode).toBe(403);
  });

  it('deactivation removes access immediately', async () => {
    const member = await addMember(a, 'leaver', 'operator');
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}`, member)).statusCode).toBe(200);
    const res = await call('POST', `/v1/workspaces/${a.workspaceId}/members/${member.userId}/deactivate`, a.owner, {
      key: key(),
    });
    expect(res.statusCode).toBe(200);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}`, member)).statusCode).toBe(404);
    const cross = await call('POST', `/v1/workspaces/${b.workspaceId}/members/${a.owner.userId}/deactivate`, b.owner, {
      key: key(),
    });
    expect(cross.statusCode).toBe(404);
  });
});

// Audit and support access ------------------------------------------------------------------------

describe('audit and support access', () => {
  it('shows the workspace audit log to owners only, never another tenant’s events', async () => {
    const res = await call('GET', `/v1/workspaces/${a.workspaceId}/audit?limit=100`, a.owner);
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: { action: string; targetId: string | null }[] }>().items;
    expect(items.some((i) => i.action === 'workspace.created' && i.targetId === a.workspaceId)).toBe(true);
    expect(items.some((i) => i.targetId === b.workspaceId)).toBe(false);
    const operator = await addMember(a, 'auditor', 'operator');
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}/audit`, operator)).statusCode).toBe(403);
    expect((await call('GET', `/v1/workspaces/${b.workspaceId}/audit`, a.owner)).statusCode).toBe(404);
  });

  it('pages through the audit log without repeating or skipping events (microsecond cursor)', async () => {
    const all = (await call('GET', `/v1/workspaces/${a.workspaceId}/audit?limit=100`, a.owner)).json<{
      items: { id: string }[];
    }>();
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 200; page += 1) {
      const query: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
      const res = await call('GET', `/v1/workspaces/${a.workspaceId}/audit?limit=2${query}`, a.owner);
      const body = res.json<{ items: { id: string }[]; nextCursor: string | null }>();
      seen.push(...body.items.map((i) => i.id));
      cursor = body.nextCursor;
      if (cursor === null) break;
    }
    expect(seen.slice(0, all.items.length)).toEqual(all.items.map((i) => i.id));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('opens support access only for a platform admin with MFA; it is read-only and audited', async () => {
    const body = { workspaceId: a.workspaceId, reason: 'Ticket 4711: owner cannot see the member list', minutes: 30 };
    const nonAdmin = await call('POST', '/v1/support/access', a.owner, { body });
    expect(errorOf(nonAdmin).code).toBe('forbidden');
    // The service already recorded this denial; the API does not add a second event (finding N6).
    const events = await migrator.query<{ event_type: string }>(
      `SELECT event_type FROM app.security_events WHERE correlation_id = $1 ORDER BY event_type`,
      [errorOf(nonAdmin).correlationId],
    );
    expect(events.rows.map((r) => r.event_type)).toEqual(['support_access.open_denied']);

    const admin = await newUser('admin');
    await migrator.query(
      `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason) VALUES ($1, 'platform_admin', $2)`,
      [admin.userId, 'api integration test fixture'],
    );
    const noMfa = await call('POST', '/v1/support/access', admin, { body });
    expect(errorOf(noMfa).code).toBe('mfa_required');
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}`, admin)).statusCode).toBe(404);

    // A single method such as `otp` is not a second factor by itself (review finding L2).
    const otpOnly = {
      ...admin,
      ...(await sessionFor(admin.userId, login(`a-${randomUUID()}`, admin.email, { amr: ['otp'] }))),
    };
    expect(errorOf(await call('POST', '/v1/support/access', otpOnly, { body })).code).toBe('mfa_required');
    const mfaLogin = login(`admin-mfa-${randomUUID()}`, admin.email, { amr: ['pwd', 'mfa'] });
    const stepped = { ...admin, ...(await sessionFor(admin.userId, mfaLogin)) };
    const tooLong = await call('POST', '/v1/support/access', stepped, { body: { ...body, minutes: 241 } });
    expect(tooLong.statusCode).toBe(400);
    const opened = await call('POST', '/v1/support/access', stepped, { body });
    expect(opened.statusCode).toBe(201);
    const { grantId } = opened.json<{ grantId: string }>();

    const view = await call('GET', `/v1/workspaces/${a.workspaceId}`, stepped);
    expect(view.json()).toMatchObject({ access: { kind: 'support', role: 'support_readonly' } });
    // Bound to the session that passed the step-up (review finding L3).
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}`, admin)).statusCode).toBe(404);
    const write = await call('POST', `/v1/workspaces/${a.workspaceId}/invitations`, stepped, {
      key: key(),
      body: { email: `s-${suffix()}@example.test`, role: 'customer' },
    });
    expect(write.statusCode).toBe(403);
    // Module commands are refused for support actors too (review finding L1).
    const moduleWrite = await call('POST', `/v1/workspaces/${a.workspaceId}/probe/ping`, stepped, {
      key: key(),
      body: { n: 1 },
    });
    expect(moduleWrite.statusCode).toBe(403);
    expect((await call('GET', `/v1/workspaces/${b.workspaceId}`, stepped)).statusCode).toBe(404);
    // A module that writes inside a read cannot write as support (finding N1); as a member it can.
    const sneaky = await call('GET', `/v1/workspaces/${a.workspaceId}/probe/write-in-read`, stepped);
    expect(sneaky.statusCode).toBe(500);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}/probe/write-in-read`, a.owner)).statusCode).toBe(200);
    const audit = (await call('GET', `/v1/workspaces/${a.workspaceId}/audit?limit=100`, a.owner)).json<{
      items: { action: string; actorId: string | null }[];
    }>();
    expect(audit.items.some((i) => i.action === 'support.access_used' && i.actorId === admin.userId)).toBe(true);
    expect(audit.items.some((i) => i.action === 'probe.pinged' && i.actorId === admin.userId)).toBe(false);
    expect(audit.items.some((i) => i.action === 'probe.wrote_in_read' && i.actorId === admin.userId)).toBe(false);

    // Only the holder can revoke; afterwards the grant is gone.
    const strangerRevoke = await call('POST', `/v1/support/access/${grantId}/revoke`, a.owner);
    expect(strangerRevoke.statusCode).toBe(404);
    expect((await call('POST', `/v1/support/access/not-a-uuid/revoke`, stepped)).statusCode).toBe(400);
    expect((await call('POST', `/v1/support/access/${grantId}/revoke`, stepped)).statusCode).toBe(204);
    expect((await call('GET', `/v1/workspaces/${a.workspaceId}`, stepped)).statusCode).toBe(404);

    // Logout closes the grants of that session in the record, too (finding N8).
    const again = { ...admin, ...(await sessionFor(admin.userId, mfaLogin)) };
    const second = await call('POST', '/v1/support/access', again, { body });
    expect(second.statusCode).toBe(201);
    const secondId = second.json<{ grantId: string }>().grantId;
    expect((await call('POST', '/v1/auth/logout', again)).statusCode).toBe(204);
    const closed = await asWorkspace(a, (tx) =>
      tx.query<{ revoked_at: Date | null }>(
        `SELECT revoked_at FROM app.support_access_grants WHERE workspace_id = $1 AND id = $2`,
        [a.workspaceId, secondId],
      ),
    );
    expect(closed.rows[0]?.revoked_at).not.toBeNull();
  });

  it('records in-workspace and cross-tenant denials as security events (review finding L4)', async () => {
    const op = await addMember(a, 'denied-op', 'operator');
    const forbidden = await call('GET', `/v1/workspaces/${a.workspaceId}/audit`, op);
    expect(forbidden.statusCode).toBe(403);
    const foreign = await call('GET', `/v1/workspaces/${b.workspaceId}/members`, op);
    expect(foreign.statusCode).toBe(404);
    const { rows } = await migrator.query<{ correlation_id: string; metadata: Record<string, unknown> }>(
      `SELECT correlation_id, metadata FROM app.security_events
        WHERE user_id = $1 AND event_type = 'authz.denied' ORDER BY occurred_at`,
      [op.userId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      correlation_id: errorOf(forbidden).correlationId,
      metadata: { status: 403, method: 'GET', route: '/v1/workspaces/:workspaceId/audit', workspaceId: a.workspaceId },
    });
    expect(rows[1]).toMatchObject({
      correlation_id: errorOf(foreign).correlationId,
      metadata: { status: 404, route: '/v1/workspaces/:workspaceId/members', workspaceId: b.workspaceId },
    });
    // At most ten denial events per user and route per minute; the rest are counted (finding N5).
    const noisy = await addMember(a, 'noisy-op', 'operator');
    for (let i = 0; i < 15; i += 1) {
      expect((await call('GET', `/v1/workspaces/${a.workspaceId}/audit`, noisy)).statusCode).toBe(403);
    }
    const noisyRows = await migrator.query(
      `SELECT 1 FROM app.security_events WHERE user_id = $1 AND event_type = 'authz.denied'`,
      [noisy.userId],
    );
    expect(noisyRows.rowCount).toBe(10);
    // A burst that goes quiet is still reported in full: the server writes the pending count when it
    // closes (finding L-1); a second instance so the shared one stays open.
    const quiet = await addMember(a, 'quiet-op', 'operator');
    const second = await newApp();
    for (let i = 0; i < 13; i += 1) {
      const res = await call('GET', `/v1/workspaces/${a.workspaceId}/audit`, quiet, { target: second });
      expect(res.statusCode).toBe(403);
    }
    await second.close();
    const summary = await migrator.query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM app.security_events WHERE user_id = $1 AND event_type = 'authz.denied_suppressed'`,
      [quiet.userId],
    );
    expect(summary.rows.map((r) => r.metadata)).toEqual([
      { route: '/v1/workspaces/:workspaceId/audit', suppressed: 3 },
    ]);
    // The API role still cannot read security events.
    await expect(
      withContext(runtime, { userId: op.userId }, (tx) => tx.query('SELECT 1 FROM app.security_events')),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

// Module host -------------------------------------------------------------------------------------

describe('module host', () => {
  it('gives module routes session auth, server-resolved tenancy and idempotent writes', async () => {
    const base = `/v1/workspaces/${a.workspaceId}/probe`;
    expect((await call('GET', `${base}/whoami`, null)).statusCode).toBe(401);
    expect((await call('GET', `${base}/whoami`, a.owner)).json()).toEqual({
      workspaceId: a.workspaceId,
      role: 'owner',
    });
    expect((await call('GET', `/v1/workspaces/${b.workspaceId}/probe/whoami`, a.owner)).statusCode).toBe(404);
    expect(errorOf(await call('POST', `${base}/ping`, a.owner, { body: { n: 1 } })).code).toBe(
      'idempotency_key_required',
    );
    expect(
      (await call('POST', `${base}/ping`, a.owner, { body: { n: 1 }, key: key(), headers: { 'x-csrf-token': '' } }))
        .statusCode,
    ).toBe(403);
    const k = key();
    const first = await call('POST', `${base}/ping`, a.owner, { body: { n: 1 }, key: k });
    const again = await call('POST', `${base}/ping`, a.owner, { body: { n: 1 }, key: k });
    expect([first.statusCode, again.statusCode]).toEqual([201, 201]);
    expect([first.headers['idempotent-replayed'], again.headers['idempotent-replayed']]).toEqual(['false', 'true']);
    expect(
      (await call('POST', `/v1/workspaces/${b.workspaceId}/probe/ping`, a.owner, { body: {}, key: key() })).statusCode,
    ).toBe(404);
  });

  it('refuses invalid or duplicate module names', async () => {
    const routes = () => Promise.resolve();
    await expect(
      buildApp({
        config,
        pool: runtime,
        logger: false,
        oidc: createOidcLogin({
          issuer: new URL(config.OIDC_ISSUER),
          clientId: CLIENT_ID,
          redirectUri: `${API_ORIGIN}/v1/auth/callback`,
          allowInsecure: true,
        }),
        modules: [{ name: '../x', routes }],
      }),
    ).rejects.toThrow('module name');
    await expect(
      buildApp({
        config,
        pool: runtime,
        logger: false,
        oidc: createOidcLogin({
          issuer: new URL(config.OIDC_ISSUER),
          clientId: CLIENT_ID,
          redirectUri: `${API_ORIGIN}/v1/auth/callback`,
          allowInsecure: true,
        }),
        modules: [
          { name: 'dup', routes },
          { name: 'dup', routes },
        ],
      }),
    ).rejects.toThrow('module name');
  });
});

// F2: provisioning, catalog and module lifecycle over HTTP ----------------------------------------

describe('provisioning, catalog and module lifecycle (F2)', () => {
  const tag = suffix();
  const base = `mod.f2${tag}-base`;
  const dep = `mod.f2${tag}-dep`;
  const draft = `mod.f2${tag}-draft`;
  const capabilityKey = `capability.f2${tag}`;
  const industryKey = `industry.f2${tag}`;
  const planKey = `plan-f2${tag}`;
  const pilotPlanKey = `plan-f2${tag}-pilot`;
  const templateId = `tpl.f2${tag}`;
  const draftTemplateId = `tpl.f2draft${tag}`;
  const pilotTemplateId = `tpl.f2pilot${tag}`;
  let ws: string;
  let admin: User;

  function manifest(
    id: string,
    status: 'available' | 'proposed',
    requires: { module: string; range: string }[] = [],
  ): unknown {
    const base = structuredClone(EXAMPLE_MANIFEST);
    const evidenced = status === 'available';
    return {
      ...base,
      identity: { ...base.identity, id, name: id, category: capabilityKey, industries: ['*'], status },
      dependencies: {
        ...base.dependencies,
        requires,
        conflicts: [],
        capabilities: { provides: [capabilityKey], requires: [] },
      },
      governance: {
        ...base.governance,
        securityReview: evidenced ? 'passed' : 'none',
        testEvidence: evidenced ? ['tests/integration/api-http.test.ts'] : [],
      },
    };
  }

  const provisionBody = (workspaceId: string, slug: string) => ({
    tenantId: a.tenantId,
    workspaceId,
    slug,
    name: 'Operations',
    planKey,
    templateId,
    templateVersion: '0.1.0',
  });

  beforeAll(async () => {
    const template = {
      ...structuredClone(EXAMPLE_TEMPLATE),
      id: templateId,
      version: '0.1.0',
      name: templateId,
      industries: [industryKey],
      status: 'available',
      modules: [
        { module: base, range: '^0.1.0', config: {} },
        { module: dep, range: '^0.1.0', config: {} },
      ],
      roleProfiles: [{ key: 'owner', role: 'owner', label: 'Owner' }],
      assistantProfiles: [],
      navigation: [],
    };
    await withContext(migrator, {}, (tx) =>
      syncRegistry(
        tx,
        {
          taxonomy: [
            ...TAXONOMY_ROOTS,
            { key: capabilityKey, kind: 'capability', label: 'Test capability', description: 'API test capability.' },
            { key: industryKey, kind: 'industry', label: 'Test industry', description: 'API test industry.' },
          ],
          modules: [
            manifest(base, 'available'),
            manifest(dep, 'available', [{ module: base, range: '^0.1.0' }]),
            manifest(draft, 'proposed'),
          ],
          // A template that is not available yet must never be offered.
          templates: [
            template,
            { ...structuredClone(template), id: draftTemplateId, name: draftTemplateId, status: 'proposed' },
            // A tested template is offered only under an active pre-release subscription.
            { ...structuredClone(template), id: pilotTemplateId, name: pilotTemplateId, status: 'tested' },
          ],
          plans: [
            {
              key: planKey,
              name: 'API test',
              preReleaseAllowed: false,
              modules: [base, dep],
              quotas: { active_modules: 5 },
            },
            // Assigned by the platform only, so never offered to a tenant.
            { key: pilotPlanKey, name: 'API pilot', preReleaseAllowed: true, modules: [base], quotas: {} },
          ],
        },
        'local',
      ),
    );
    admin = await newUser('f2admin');
    await migrator.query(
      `INSERT INTO app.platform_role_bindings (user_id, role_key, granted_reason) VALUES ($1, 'platform_admin', $2)`,
      [admin.userId, 'api integration test fixture'],
    );
    ws = randomUUID();
  });

  it('provisions a workspace for a tenant owner and reports the finished run', async () => {
    const res = await call('POST', '/v1/provisioning/workspaces', a.owner, {
      key: key(),
      body: provisionBody(ws, `ops-${suffix()}`),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ status: string; attempts: number }>()).toMatchObject({ status: 'succeeded', attempts: 1 });

    const status = await call('GET', `/v1/provisioning/workspaces/${ws}`, a.owner);
    expect(status.json<{ status: string; completedSteps: string[] }>()).toMatchObject({ status: 'succeeded' });

    const modules = await call('GET', `/v1/workspaces/${ws}/modules`, a.owner);
    const items = modules.json<{ items: { moduleId: string; status: string }[] }>().items;
    expect(items.map((i) => [i.moduleId, i.status]).sort()).toEqual([
      [base, 'active'],
      [dep, 'active'],
    ]);
  });

  it('refuses provisioning without an Idempotency-Key, when unauthenticated, and from a non-owner', async () => {
    const noKey = await call('POST', '/v1/provisioning/workspaces', a.owner, {
      body: provisionBody(randomUUID(), 'nokey'),
    });
    expect(errorOf(noKey).code).toBe('idempotency_key_required');

    const anonymous = await call('POST', '/v1/provisioning/workspaces', null, {
      key: key(),
      body: provisionBody(randomUUID(), 'anon'),
    });
    expect(anonymous.statusCode).toBe(401);

    const manager = await addMember(a, 'mgr-f2', 'manager');
    const asManager = await call('POST', '/v1/provisioning/workspaces', manager, {
      key: key(),
      body: provisionBody(randomUUID(), 'mgr'),
    });
    expect(errorOf(asManager).code).toBe('forbidden');

    // Cross-tenant: an owner of tenant B cannot provision into tenant A.
    const crossTenant = await call('POST', '/v1/provisioning/workspaces', b.owner, {
      key: key(),
      body: provisionBody(randomUUID(), 'xtenant'),
    });
    expect(errorOf(crossTenant).code).toBe('forbidden');
  });

  it('refuses provisioning for an owner whose tenant is suspended', async () => {
    const c = await newOrg('f2suspended');
    await withContext(runtime, { tenantId: c.tenantId, workspaceId: c.workspaceId, userId: c.owner.userId }, (tx) =>
      tx.query(`UPDATE app.tenants SET status = 'suspended' WHERE id = $1`, [c.tenantId]),
    );
    const res = await call('POST', '/v1/provisioning/workspaces', c.owner, {
      key: key(),
      body: { ...provisionBody(randomUUID(), 'suspended'), tenantId: c.tenantId },
    });
    expect(errorOf(res).code).toBe('forbidden');
  });

  it('shows run status and allows retry to owners of that workspace only', async () => {
    const anonymous = await call('GET', `/v1/provisioning/workspaces/${ws}`, null);
    expect(anonymous.statusCode).toBe(401);

    const other = await call('GET', `/v1/provisioning/workspaces/${ws}`, b.owner);
    expect(errorOf(other).code).toBe('not_found');

    const retryNotAllowed = await call('POST', `/v1/provisioning/workspaces/${ws}/retry`, a.owner, { key: key() });
    expect(errorOf(retryNotAllowed).code).toBe('conflict');

    const crossRetry = await call('POST', `/v1/provisioning/workspaces/${ws}/retry`, b.owner, { key: key() });
    expect(errorOf(crossRetry).code).toBe('not_found');
  });

  it('offers a tenant owner the plans it may use and the available templates with their modules', async () => {
    type Offers = {
      plans: { planKey: string; name: string; modules: string[]; quotas: { quotaKey: string; limit: number }[] }[];
      templates: {
        templateId: string;
        version: string;
        name: string;
        modules: { moduleId: string; versionRange: string }[];
      }[];
    };
    const expectedTemplate = {
      templateId,
      version: '0.1.0',
      name: templateId,
      modules: [
        { moduleId: base, versionRange: '^0.1.0' },
        { moduleId: dep, versionRange: '^0.1.0' },
      ],
    };
    const expectedPlan = {
      planKey,
      name: 'API test',
      modules: [base, dep],
      quotas: [{ quotaKey: 'active_modules', limit: 5 }],
    };

    // Tenant a subscribed to planKey when its workspace was provisioned: only that plan is usable.
    const subscribed = await call('GET', `/v1/catalog/offers?tenantId=${a.tenantId}`, a.owner);
    expect(subscribed.statusCode).toBe(200);
    const own = subscribed.json<Offers>();
    expect(own.plans).toEqual([expectedPlan]);
    expect(own.templates).toContainEqual(expectedTemplate);
    expect(own.templates.map((t) => t.templateId)).not.toContain(draftTemplateId);

    // A tenant without a subscription sees every self-selectable plan, never a pre-release one.
    const fresh = await newOrg('offers');
    const open = (await call('GET', `/v1/catalog/offers?tenantId=${fresh.tenantId}`, fresh.owner)).json<Offers>();
    expect(open.plans).toContainEqual(expectedPlan);
    expect(open.plans.map((p) => p.planKey)).not.toContain(pilotPlanKey);
    expect(open.templates).toContainEqual(expectedTemplate);
    expect(open.templates.map((t) => t.templateId)).not.toContain(draftTemplateId);
    // Tested templates follow the provisioning rule: never without a pre-release subscription.
    expect(own.templates.map((t) => t.templateId)).not.toContain(pilotTemplateId);
    expect(open.templates.map((t) => t.templateId)).not.toContain(pilotTemplateId);
  });

  it('offers tested templates only to a tenant with an active pre-release subscription', async () => {
    type Offers = { plans: { planKey: string }[]; templates: { templateId: string }[] };
    // Only the platform assigns a pre-release plan; here the fixture does it directly.
    const subscribed = async (label: string, status: 'active' | 'suspended') => {
      const org = await newOrg(label);
      await asWorkspace(org, (tx) =>
        tx.query(`INSERT INTO app.tenant_subscriptions (tenant_id, plan_key, status) VALUES ($1, $2, $3)`, [
          org.tenantId,
          pilotPlanKey,
          status,
        ]),
      );
      return (await call('GET', `/v1/catalog/offers?tenantId=${org.tenantId}`, org.owner)).json<Offers>();
    };
    const active = await subscribed('pilot-offers', 'active');
    expect(active.plans.map((p) => p.planKey)).toEqual([pilotPlanKey]);
    expect(active.templates.map((t) => t.templateId)).toEqual(expect.arrayContaining([templateId, pilotTemplateId]));
    expect(active.templates.map((t) => t.templateId)).not.toContain(draftTemplateId);

    // A suspended pre-release subscription offers nothing, tested templates included.
    const suspended = await subscribed('pilot-suspended', 'suspended');
    expect(suspended.plans).toEqual([]);
    expect(suspended.templates.map((t) => t.templateId)).not.toContain(pilotTemplateId);
  });

  it('refuses offers to anonymous callers, non-owners and other tenants', async () => {
    expect((await call('GET', `/v1/catalog/offers?tenantId=${a.tenantId}`, null)).statusCode).toBe(401);
    const crossTenant = await call('GET', `/v1/catalog/offers?tenantId=${a.tenantId}`, b.owner);
    expect(crossTenant.statusCode).toBe(403);
    expect(errorOf(crossTenant).code).toBe('forbidden');
    const stranger = await newUser('offers-stranger');
    expect((await call('GET', `/v1/catalog/offers?tenantId=${a.tenantId}`, stranger)).statusCode).toBe(403);
    expect((await call('GET', '/v1/catalog/offers', a.owner)).statusCode).toBe(400);

    // A member of the same tenant who is not its owner is refused too, and every refusal is a
    // security event, so probing other tenants' identifiers leaves a trail (review 2.9, F4 and F5).
    const manager = await addMember(a, 'offers-mgr', 'manager');
    const sameTenant = await call('GET', `/v1/catalog/offers?tenantId=${a.tenantId}`, manager);
    expect(sameTenant.statusCode).toBe(403);
    expect(errorOf(sameTenant).code).toBe('forbidden');
    for (const [user, response] of [
      [manager, sameTenant],
      [stranger, null],
    ] as const) {
      const { rows } = await migrator.query<{ correlation_id: string; metadata: Record<string, unknown> }>(
        `SELECT correlation_id, metadata FROM app.security_events
          WHERE user_id = $1 AND event_type = 'authz.denied' AND metadata->>'route' = '/v1/catalog/offers'`,
        [user.userId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.metadata).toMatchObject({ status: 403, method: 'GET' });
      if (response) expect(rows[0]?.correlation_id).toBe(errorOf(response).correlationId);
    }
  });

  it('lists only available modules in discovery; the founder view shows every status to platform admins only', async () => {
    const discovery = await call('GET', '/v1/catalog/modules', a.owner);
    const ids = discovery.json<{ items: { moduleId: string; status: string }[] }>().items;
    expect(ids.map((i) => i.moduleId)).toEqual(expect.arrayContaining([base, dep]));
    expect(ids.map((i) => i.moduleId)).not.toContain(draft);
    expect(ids.every((i) => i.status === 'available')).toBe(true);

    const notAdmin = await call('GET', '/v1/platform/catalog', a.owner);
    expect(errorOf(notAdmin).code).toBe('forbidden');
    const founder = await call('GET', '/v1/platform/catalog', admin);
    const all = founder.json<{ items: { moduleId: string; status: string }[] }>().items;
    expect(all.find((i) => i.moduleId === draft)?.status).toBe('proposed');
  });

  it('installs, configures and disables modules for the owner; a manager cannot change modules', async () => {
    const manager = await addMember(a, 'mgr-f2b', 'manager');
    const refused = await call('POST', `/v1/workspaces/${a.workspaceId}/modules/install`, manager, {
      key: key(),
      body: { modules: [{ module: base }] },
    });
    expect(errorOf(refused).code).toBe('forbidden');

    const installed = await call('POST', `/v1/workspaces/${a.workspaceId}/modules/install`, a.owner, {
      key: key(),
      body: { modules: [{ module: base }] },
    });
    expect(installed.statusCode).toBe(200);
    expect(installed.json<{ changed: string[] }>().changed).toEqual([base]);

    const badConfig = await call('PUT', `/v1/workspaces/${a.workspaceId}/modules/${base}/configuration`, a.owner, {
      key: key(),
      body: { overrides: { noSuchKey: true } },
    });
    expect(errorOf(badConfig).code).toBe('validation_failed');

    const disabled = await call('POST', `/v1/workspaces/${ws}/modules/${dep}/disable`, a.owner, { key: key() });
    expect(disabled.json<{ module: string; status: string }>()).toEqual({ module: dep, status: 'disabled' });
    const list = await call('GET', `/v1/workspaces/${ws}/modules`, a.owner);
    expect(
      list.json<{ items: { moduleId: string; status: string }[] }>().items.find((i) => i.moduleId === dep)?.status,
    ).toBe('disabled');

    // Review R6: the owner sees module configuration; a manager sees the modules without it.
    const ownerList = await call('GET', `/v1/workspaces/${a.workspaceId}/modules`, a.owner);
    const ownerItems = ownerList.json<{ items: { moduleId: string; config?: unknown }[] }>().items;
    expect(ownerItems.length).toBeGreaterThan(0);
    expect(ownerItems.every((i) => i.config !== undefined)).toBe(true);
    const managerList = await call('GET', `/v1/workspaces/${a.workspaceId}/modules`, manager);
    expect(managerList.statusCode).toBe(200);
    const managerItems = managerList.json<{ items: { moduleId: string; config?: unknown }[] }>().items;
    expect(managerItems.length).toBe(ownerItems.length);
    expect(managerItems.some((i) => 'config' in i)).toBe(false);
  });

  it('maps refused module commands to conflict, never to a server error, and stays inside the tenant', async () => {
    const unknown = await call('POST', `/v1/workspaces/${a.workspaceId}/modules/install`, a.owner, {
      key: key(),
      body: { modules: [{ module: `mod.f2${tag}-missing` }] },
    });
    expect(unknown.statusCode).toBe(409);
    expect(errorOf(unknown).code).toBe('conflict');

    const notEntitled = await call('POST', `/v1/workspaces/${a.workspaceId}/modules/install`, a.owner, {
      key: key(),
      body: { modules: [{ module: draft }] },
    });
    expect(errorOf(notEntitled).code).toBe('conflict');

    const foreign = await call('GET', `/v1/workspaces/${ws}/modules`, b.owner);
    expect(errorOf(foreign).code).toBe('not_found');
  });
});
