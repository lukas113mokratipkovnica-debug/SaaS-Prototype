import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { listAudit, recordSecurityEvent } from '@saas/audit';
import { authorize } from '@saas/authorization';
import {
  CatalogPage,
  ConfigureModuleRequest,
  ConfigureModuleResponse,
  InstallModulesRequest,
  InstallModulesResponse,
  ModuleActionParams,
  ModuleParams,
  ModuleStateResponse,
  OffersPage,
  OffersQuery,
  PlatformCatalogPage,
  ProvisionWorkspaceRequest,
  ProvisioningStatusResponse,
  UpgradeModuleRequest,
  UpgradeModuleResponse,
  WorkspaceIdParams,
  WorkspaceModulesPage,
  AcceptInvitationRequest,
  AcceptInvitationResponse,
  AuditPage,
  ChangeRoleRequest,
  CommandAccepted,
  DEFAULT_LOCALE,
  CreateInvitationRequest,
  CreateInvitationResponse,
  CreateOrganizationRequest,
  CreateOrganizationResponse,
  ErrorBody,
  HealthResponse,
  IdempotencyKey,
  InvitationParams,
  LogoutResponse,
  MeResponse,
  InvitationPage,
  MemberPage,
  MemberParams,
  MyWorkspacesResponse,
  PageQuery,
  SupportAccessRequest,
  SupportAccessResponse,
  SupportGrantParams,
  WorkspaceParams,
  WorkspaceResponse,
} from '@saas/contracts';
import { withContext, type Pool, type Tx } from '@saas/db';
import { retryOnReceiptRace, runIdempotent, type CommandResponse } from '@saas/execution';
import { compareVersions } from '@saas/module-sdk';
import { configureModule, installModules, transitionModule, upgradeModule } from '@saas/modules';
import { provisionWorkspace, provisioningStatus, retryProvisioning } from '@saas/provisioning';
import {
  createSession,
  csrfTokenFor,
  hasRecentMfa,
  provisionUser,
  revokeAllSessions,
  revokeSession,
} from '@saas/identity';
import type { WorkspaceActor } from '@saas/authorization';
import {
  acceptInvitation,
  changeMemberRole,
  closeSupportGrantsForSessions,
  createInvitation,
  createOrganization,
  deactivateMember,
  ForbiddenError,
  getWorkspace,
  listInvitations,
  listMembers,
  listMyWorkspaces,
  openSupportAccess,
  revokeInvitation,
  revokeSupportAccess,
  withWorkspace,
  WorkspaceAccessDeniedError,
} from '@saas/tenancy';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { ApiConfig } from './config.js';
import { createDenialLimiter, type DenialLimiter } from './denials.js';
import { HttpError, loggableError, toPublicError } from './errors.js';
import { DomainError } from '@saas/module-kernel';
import { isValidModuleName, type ModuleRegistration } from './module-host.js';
import { memberCommandScope } from './module-scope.js';
import { decodeTransaction, encodeTransaction, type OidcLogin } from './oidc.js';
import {
  clearSessionCookie,
  cookieNames,
  requireSession,
  setSessionCookie,
  type AuthenticatedRequest,
} from './session.js';

export interface AppDependencies {
  config: ApiConfig;
  pool: Pool;
  oidc: OidcLogin;
  /** false disables request logging (tests); otherwise the configured LOG_LEVEL applies. */
  logger?: boolean;
  /** Business modules' routes, mounted under /v1/workspaces/:workspaceId/<name>. */
  modules?: readonly ModuleRegistration[];
  /** Bounds denial security events per user and route; tests pass their own. */
  denialLimiter?: DenialLimiter;
}

const CORRELATION_ID = /^[A-Za-z0-9._-]{8,64}$/;
const LOGIN_TTL_SECONDS = 600;
/** Rate-limit classes (per client IP, per process; see docs/SECURITY.md for the shared-store gap). */
const RATE = {
  default: { max: 600, timeWindow: '1 minute' },
  auth: { max: 20, timeWindow: '1 minute' },
  sensitive: { max: 30, timeWindow: '1 minute' },
} as const;

function send<S extends z.ZodType>(reply: FastifyReply, status: number, schema: S, body: z.input<S>): FastifyReply {
  return reply.code(status).send(schema.parse(body));
}

function idempotencyKey(request: FastifyRequest): string {
  const value = request.headers['idempotency-key'];
  if (value === undefined) {
    throw new HttpError(400, 'idempotency_key_required', 'Send an Idempotency-Key header with this request.');
  }
  const parsed = IdempotencyKey.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'validation_failed', 'The Idempotency-Key header is invalid.');
  }
  return parsed.data;
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const { config, pool, oidc } = deps;
  const secure = config.cookieSecure;
  const names = cookieNames(secure);
  const guard = {
    pool,
    secure,
    allowedOrigins: new Set([config.WEB_ORIGIN, config.API_PUBLIC_ORIGIN]),
  };

  const app = Fastify({
    bodyLimit: 16 * 1024,
    // Trust exactly the configured number of proxy hops for the client address (rate limits).
    trustProxy: (_address: string, hop: number) => hop < config.TRUST_PROXY_HOPS,
    requestIdHeader: false,
    genReqId: (raw: IncomingMessage) => {
      const presented = raw.headers['x-correlation-id'];
      return typeof presented === 'string' && CORRELATION_ID.test(presented) ? presented : randomUUID();
    },
    logger:
      deps.logger === false
        ? false
        : {
            level: config.LOG_LEVEL,
            // Paths only: query strings can carry OIDC codes and state. No headers, so no cookies or tokens.
            serializers: {
              req: (req: { method: string; url: string; ip?: string }) => ({
                method: req.method,
                path: req.url.split('?')[0],
              }),
              res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
            },
          },
  });

  // JSON only: drop Fastify's default text/plain parser (also a cross-site "simple request" type).
  app.removeContentTypeParser('text/plain');
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    ...RATE.default,
    errorResponseBuilder: (_request, context) =>
      new HttpError(429, 'rate_limited', `Too many requests; retry in ${context.after}.`),
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-correlation-id', request.id);
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('cache-control', 'no-store');
    // English is the only application language (Amendment V2.2).
    reply.header('content-language', DEFAULT_LOCALE);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    if (secure) reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    return payload;
  });

  /** Session user per request, so the error handler can attribute denials (review finding L4). */
  const requestUser = new WeakMap<FastifyRequest, string>();
  const denialLimiter = deps.denialLimiter ?? createDenialLimiter();

  /**
   * Persist an authorization denial as a security event in its own transaction: the request's
   * transaction rolled back with the error. At most a few per user and route per minute
   * (`denials.ts`); a failure to record is logged and never changes the response.
   */
  const recordDenial = async (request: FastifyRequest, statusCode: number, reason?: string): Promise<void> => {
    const userId = requestUser.get(request);
    if (userId === undefined) return;
    const route = request.routeOptions.url ?? 'unknown';
    const admitted = denialLimiter.admit(userId, route);
    if (admitted === null) return;
    const workspaceId = WorkspaceParams.loose().safeParse(request.params).data?.workspaceId;
    try {
      await withContext(pool, { userId }, (tx) =>
        recordSecurityEvent(tx, {
          userId,
          eventType: 'authz.denied',
          outcome: 'denied',
          correlationId: request.id,
          metadata: {
            status: statusCode,
            method: request.method,
            route,
            ...(admitted.suppressedBefore > 0 ? { suppressedBefore: admitted.suppressedBefore } : {}),
            ...(workspaceId === undefined ? {} : { workspaceId }),
            ...(reason === undefined ? {} : { reason: reason.slice(0, 200) }),
          },
        }),
      );
    } catch (recordError) {
      request.log.error({ err: loggableError(recordError) }, 'could not record denial');
    }
  };

  /**
   * Write the counts of denials that were suppressed and that no later recorded denial will carry
   * (re-review finding L-1): once a minute, and for every pending count when the server closes.
   */
  const flushSuppressedDenials = async (all: boolean): Promise<void> => {
    for (const o of denialLimiter.takeOverflow({ all })) {
      try {
        await withContext(pool, { userId: o.userId }, (tx) =>
          recordSecurityEvent(tx, {
            userId: o.userId,
            eventType: 'authz.denied_suppressed',
            outcome: 'denied',
            correlationId: randomUUID(),
            metadata: { route: o.route, suppressed: o.suppressed },
          }),
        );
      } catch (flushError) {
        app.log.error({ err: loggableError(flushError) }, 'could not record suppressed denials');
      }
    }
  };
  // One flush at a time; close waits for a running one before the final flush (I-D).
  let denialFlush: Promise<void> | null = null;
  const denialFlushTimer = setInterval(() => {
    denialFlush ??= flushSuppressedDenials(false).finally(() => {
      denialFlush = null;
    });
  }, 60_000);
  denialFlushTimer.unref();
  app.addHook('onClose', async () => {
    clearInterval(denialFlushTimer);
    await denialFlush;
    await flushSuppressedDenials(true);
  });

  /**
   * Record the end of support grants whose session ended (findings N8, I-4). The session itself is
   * already revoked and the grants are unusable without it, so a failure here is logged and never
   * turns a completed logout or login into an error.
   */
  const closeEndedSupportGrants = async (
    request: FastifyRequest,
    target: { userId: string; sessionId?: string },
  ): Promise<void> => {
    try {
      await closeSupportGrantsForSessions(pool, target, request.id);
    } catch (closeError) {
      request.log.error({ err: loggableError(closeError) }, 'could not close support grants');
    }
  };

  app.setErrorHandler(async (error, request, reply) => {
    const mapped = toPublicError(error);
    if (error instanceof ForbiddenError && !error.recorded)
      await recordDenial(request, mapped.statusCode, error.reason);
    else if (error instanceof WorkspaceAccessDeniedError) await recordDenial(request, mapped.statusCode);
    else if (error instanceof DomainError && error.kind === 'forbidden')
      await recordDenial(request, mapped.statusCode, error.code);
    if (mapped.statusCode >= 500) request.log.error({ err: loggableError(error) }, 'request failed');
    else if (mapped.logReason !== undefined) request.log.info({ reason: mapped.logReason }, mapped.code);
    return reply.code(mapped.statusCode).send(
      ErrorBody.parse({
        error: {
          code: mapped.code,
          message: mapped.message,
          correlationId: request.id,
          ...(mapped.details === undefined ? {} : { details: mapped.details }),
        },
      }),
    );
  });
  app.setNotFoundHandler((request, reply) =>
    reply
      .code(404)
      .send(ErrorBody.parse({ error: { code: 'not_found', message: 'Route not found.', correlationId: request.id } })),
  );

  const auth = async (request: FastifyRequest): Promise<AuthenticatedRequest> => {
    const a = await requireSession(guard, request);
    requestUser.set(request, a.session.userId);
    return a;
  };

  /** Run `fn` in the workspace the request names, as the actor the server resolves for the session user. */
  const inWorkspace = <T>(
    request: FastifyRequest,
    a: AuthenticatedRequest,
    fn: (tx: Tx, actor: WorkspaceActor) => Promise<T>,
  ): Promise<T> => {
    const { workspaceId } = WorkspaceParams.loose().parse(request.params);
    return withWorkspace(
      pool,
      { userId: a.session.userId, sessionId: a.session.sessionId, workspaceId, correlationId: request.id },
      fn,
    );
  };

  /** A workspace write with its receipt, business change, audit and outbox event in one transaction. */
  const workspaceCommand = async (
    request: FastifyRequest,
    a: AuthenticatedRequest,
    operation: string,
    input: unknown,
    run: (tx: Tx, actor: WorkspaceActor) => Promise<CommandResponse>,
  ): Promise<CommandResponse & { replayed: boolean }> => {
    const key = idempotencyKey(request);
    return retryOnReceiptRace(() =>
      inWorkspace(request, a, (tx, actor) => {
        // Support access is read-only for every command, core or module (review finding L1); core
        // services also check, but a module must not be able to forget it.
        if (actor.kind !== 'member') throw new ForbiddenError('support access is read-only');
        return runIdempotent(tx, { idempotencyKey: key, operation, request: input }, () => run(tx, actor));
      }),
    );
  };

  // Health ----------------------------------------------------------------------------------------

  app.get('/healthz', { config: { rateLimit: false } }, (_request, reply) =>
    send(reply, 200, HealthResponse, { status: 'ok' }),
  );
  app.get('/readyz', { config: { rateLimit: false } }, async (_request, reply) => {
    try {
      await pool.query('SELECT 1');
      return await send(reply, 200, HealthResponse, { status: 'ok' });
    } catch {
      return send(reply, 503, HealthResponse, { status: 'unavailable' });
    }
  });

  // Authentication --------------------------------------------------------------------------------

  app.get('/v1/auth/login', { config: { rateLimit: RATE.auth } }, async (_request, reply) => {
    let begun: Awaited<ReturnType<OidcLogin['begin']>>;
    try {
      begun = await oidc.begin();
    } catch {
      throw new HttpError(503, 'service_unavailable', 'The identity provider is unavailable.');
    }
    reply.setCookie(names.login, encodeTransaction(begun.transaction), {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: LOGIN_TTL_SECONDS,
    });
    return reply.redirect(begun.url.toString(), 302);
  });

  app.get('/v1/auth/callback', { config: { rateLimit: RATE.auth } }, async (request, reply) => {
    const transaction = decodeTransaction(request.cookies[names.login]);
    reply.clearCookie(names.login, { httpOnly: true, secure, sameSite: 'lax', path: '/' });
    if (!transaction) throw new HttpError(400, 'login_failed', 'The sign-in could not be completed.');
    const login = await oidc.complete(new URL(request.url, config.API_PUBLIC_ORIGIN), transaction);
    const result = await provisionUser(pool, login, request.id);
    if (!result.ok) throw new HttpError(403, 'forbidden', 'This account is deactivated.');
    // A new login never continues an earlier session (no session fixation).
    const previous = request.cookies[names.session];
    const previousUser =
      previous !== undefined && previous !== '' ? await revokeSession(pool, previous, request.id) : null;
    const session = await createSession(pool, { userId: result.userId, login });
    await closeEndedSupportGrants(request, { userId: result.userId });
    // The replaced session may belong to someone else (shared browser): close theirs too (I-A).
    if (previousUser !== null && previousUser !== result.userId)
      await closeEndedSupportGrants(request, { userId: previousUser });
    setSessionCookie(reply, secure, session.token, session.absoluteExpiresAt);
    return reply.redirect(new URL('/', config.WEB_ORIGIN).toString(), 303);
  });

  app.post('/v1/auth/logout', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    await revokeSession(pool, a.token, request.id);
    // Without a session id: this session is revoked now, so its grants close, and so do the grants of
    // any other session of the user that ended meanwhile (I-C).
    await closeEndedSupportGrants(request, { userId: a.session.userId });
    clearSessionCookie(reply, secure);
    return reply.code(204).send();
  });

  app.post('/v1/auth/sessions/revoke-all', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    const revoked = await revokeAllSessions(pool, a.session.userId, 'revoke_all', request.id);
    await closeEndedSupportGrants(request, { userId: a.session.userId });
    clearSessionCookie(reply, secure);
    return send(reply, 200, LogoutResponse, { revoked });
  });

  app.get('/v1/me', async (request, reply) => {
    const a = await auth(request);
    const s = a.session;
    return send(reply, 200, MeResponse, {
      user: {
        id: s.userId,
        displayName: s.displayName,
        email: s.email,
        emailVerified: s.emailVerified,
        isPlatformAdmin: s.isPlatformAdmin,
      },
      session: { id: s.sessionId, authTime: s.authTime.toISOString(), mfa: hasRecentMfa(s, 12 * 60) },
      csrfToken: csrfTokenFor(a.token),
    });
  });

  // Organizations and workspaces ------------------------------------------------------------------

  app.post('/v1/organizations', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    const body = CreateOrganizationRequest.parse(request.body);
    // Self-service organizations need a verified e-mail. A repeat with the same slugs is a 409.
    if (!a.session.emailVerified) throw new ForbiddenError('verified e-mail required to create an organization');
    const created = await createOrganization(pool, a.session.userId, body, request.id);
    return send(reply, 201, CreateOrganizationResponse, created);
  });

  app.get('/v1/workspaces', async (request, reply) => {
    const a = await auth(request);
    const items = await listMyWorkspaces(pool, a.session.userId);
    return send(reply, 200, MyWorkspacesResponse, { items });
  });

  app.get('/v1/workspaces/:workspaceId', async (request, reply) => {
    const a = await auth(request);
    WorkspaceParams.parse(request.params);
    const body = await inWorkspace(request, a, async (tx, actor) => {
      const w = await getWorkspace(tx, actor);
      return { ...w, access: { kind: actor.kind, role: actor.role } };
    });
    return send(reply, 200, WorkspaceResponse, body);
  });

  // Members and invitations -----------------------------------------------------------------------

  app.get('/v1/workspaces/:workspaceId/invitations', async (request, reply) => {
    const a = await auth(request);
    WorkspaceParams.parse(request.params);
    const query = PageQuery.parse(request.query);
    const page = await inWorkspace(request, a, (tx, actor) => listInvitations(tx, actor, query));
    return send(reply, 200, InvitationPage, {
      items: page.items.map((i) => ({
        ...i,
        createdAt: i.createdAt.toISOString(),
        expiresAt: i.expiresAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    });
  });

  app.get('/v1/workspaces/:workspaceId/members', async (request, reply) => {
    const a = await auth(request);
    WorkspaceParams.parse(request.params);
    const query = PageQuery.parse(request.query);
    const page = await inWorkspace(request, a, (tx, actor) => listMembers(tx, actor, query));
    return send(reply, 200, MemberPage, {
      items: page.items.map((m) => ({ ...m, joinedAt: m.joinedAt.toISOString() })),
      nextCursor: page.nextCursor,
    });
  });

  app.post(
    '/v1/workspaces/:workspaceId/invitations',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const params = WorkspaceParams.parse(request.params);
      const body = CreateInvitationRequest.parse(request.body);
      // The token is returned once and never stored in the receipt; a replay returns no token.
      let token: string | undefined;
      const result = await workspaceCommand(request, a, 'invitation.create', { params, body }, async (tx, actor) => {
        const inv = await createInvitation(tx, actor, body, request.id);
        token = inv.token;
        return { status: 201, body: { invitationId: inv.invitationId, expiresAt: inv.expiresAt.toISOString() } };
      });
      reply.header('idempotent-replayed', String(result.replayed));
      const response = CreateInvitationResponse.parse(result.body);
      return send(reply, result.status, CreateInvitationResponse, {
        ...response,
        ...(result.replayed || token === undefined ? {} : { token }),
      });
    },
  );

  app.delete(
    '/v1/workspaces/:workspaceId/invitations/:invitationId',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const params = InvitationParams.parse(request.params);
      const result = await workspaceCommand(request, a, 'invitation.revoke', { params }, async (tx, actor) => {
        await revokeInvitation(tx, actor, params.invitationId, request.id);
        return { status: 200, body: { ok: true } };
      });
      reply.header('idempotent-replayed', String(result.replayed));
      return send(reply, result.status, CommandAccepted, CommandAccepted.parse(result.body));
    },
  );

  app.post('/v1/invitations/accept', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    const body = AcceptInvitationRequest.parse(request.body);
    // Idempotent by state: a repeat after success is a 409 already_member, never a second membership.
    const joined = await acceptInvitation(pool, a.session.userId, body.token, request.id);
    return send(reply, 200, AcceptInvitationResponse, joined);
  });

  app.put(
    '/v1/workspaces/:workspaceId/members/:userId/role',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const params = MemberParams.parse(request.params);
      const body = ChangeRoleRequest.parse(request.body);
      const result = await workspaceCommand(request, a, 'member.change_role', { params, body }, async (tx, actor) => {
        await changeMemberRole(tx, actor, params.userId, body.role, request.id);
        return { status: 200, body: { ok: true } };
      });
      reply.header('idempotent-replayed', String(result.replayed));
      return send(reply, result.status, CommandAccepted, CommandAccepted.parse(result.body));
    },
  );

  app.post(
    '/v1/workspaces/:workspaceId/members/:userId/deactivate',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const params = MemberParams.parse(request.params);
      const result = await workspaceCommand(request, a, 'member.deactivate', { params }, async (tx, actor) => {
        await deactivateMember(tx, actor, params.userId, request.id);
        return { status: 200, body: { ok: true } };
      });
      reply.header('idempotent-replayed', String(result.replayed));
      return send(reply, result.status, CommandAccepted, CommandAccepted.parse(result.body));
    },
  );

  // Audit -----------------------------------------------------------------------------------------

  app.get('/v1/workspaces/:workspaceId/audit', async (request, reply) => {
    const a = await auth(request);
    WorkspaceParams.parse(request.params);
    const query = PageQuery.parse(request.query);
    const page = await inWorkspace(request, a, (tx, actor) => {
      const decision = authorize(actor, 'audit.read');
      if (!decision.allowed) throw new ForbiddenError(decision.reason);
      return listAudit(tx, query);
    });
    return send(reply, 200, AuditPage, page);
  });

  // Platform support access -----------------------------------------------------------------------

  app.post('/v1/support/access', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    const body = SupportAccessRequest.parse(request.body);
    // Fails closed while real MFA is BLOCKED (ADR-0014): the dev IdP never asserts a second factor.
    const grant = await openSupportAccess(
      pool,
      {
        // Client fields first, server-derived fields last, so a looser schema could never let the
        // body set the caller, the session or the MFA state (review S5).
        workspaceId: body.workspaceId,
        reason: body.reason,
        minutes: body.minutes,
        userId: a.session.userId,
        sessionId: a.session.sessionId,
        hasRecentMfa: hasRecentMfa(a.session),
      },
      request.id,
    );
    return send(reply, 201, SupportAccessResponse, {
      grantId: grant.grantId,
      expiresAt: grant.expiresAt.toISOString(),
    });
  });

  app.post('/v1/support/access/:grantId/revoke', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    const { grantId } = SupportGrantParams.parse(request.params);
    await revokeSupportAccess(pool, { userId: a.session.userId, grantId }, request.id);
    return reply.code(204).send();
  });

  // Business modules ------------------------------------------------------------------------------

  const moduleNames = new Set<string>();
  for (const module of deps.modules ?? []) {
    if (!isValidModuleName(module.name) || moduleNames.has(module.name)) {
      throw new Error('invalid, reserved or duplicate module name');
    }
    moduleNames.add(module.name);
    await app.register(
      async (scope) => {
        await module.routes(scope, {
          pool,
          authenticate: auth,
          idempotencyKey,
          read: (request, fn) => auth(request).then((a) => inWorkspace(request, a, fn)),
          command: (request, operation, input, run) =>
            auth(request).then((a) => workspaceCommand(request, a, `${module.name}.${operation}`, input, run)),
        });
      },
      { prefix: `/v1/workspaces/:workspaceId/${module.name}` },
    );
  }

  // Zero-touch provisioning, catalog and module lifecycle (F2) -------------------------------------

  /** The workspace's membership and role for this user, or null when the user is not a member. */
  const membershipOf = async (
    userId: string,
    workspaceId: string,
  ): Promise<{ tenantId: string; role: string | null } | null> => {
    const r = await withContext(pool, { userId }, (tx) =>
      tx.query<{ tenant_id: string; role_key: string | null }>(
        `SELECT m.tenant_id, rb.role_key
           FROM app.memberships m
           LEFT JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id AND rb.revoked_at IS NULL
          WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'`,
        [workspaceId, userId],
      ),
    );
    const row = r.rows[0];
    return row ? { tenantId: row.tenant_id, role: row.role_key } : null;
  };

  /** One row when the user owns an active workspace of the active tenant ($1 tenant, $2 user). */
  const OWNS_ACTIVE_TENANT = `SELECT 1 FROM app.memberships m
           JOIN app.role_bindings rb ON rb.workspace_id = m.workspace_id AND rb.user_id = m.user_id AND rb.revoked_at IS NULL
           JOIN app.workspaces w ON w.id = m.workspace_id AND w.status = 'active'
           JOIN app.tenants t ON t.id = m.tenant_id AND t.status = 'active'
          WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND rb.role_key = 'owner' LIMIT 1`;

  /** Provisioning status and retry are an owner's act. Non-members get not_found (no existence oracle). */
  const requireOwnerOfWorkspace = async (userId: string, workspaceId: string): Promise<{ tenantId: string }> => {
    const m = await membershipOf(userId, workspaceId);
    if (!m) throw new HttpError(404, 'not_found', 'The workspace was not found.');
    if (m.role !== 'owner') throw new ForbiddenError('only a workspace owner may manage its provisioning');
    return { tenantId: m.tenantId };
  };

  const isPlatformAdmin = async (userId: string): Promise<boolean> => {
    const r = await withContext(pool, { userId }, (tx) =>
      tx.query(
        `SELECT 1 FROM app.platform_role_bindings p JOIN app.users u ON u.id = p.user_id AND u.status = 'active'
          WHERE p.user_id = $1 AND p.role_key = 'platform_admin' AND p.revoked_at IS NULL`,
        [userId],
      ),
    );
    return r.rows.length > 0;
  };

  app.post('/v1/provisioning/workspaces', { config: { rateLimit: RATE.sensitive } }, async (request, reply) => {
    const a = await auth(request);
    // Provisioning is keyed by workspaceId (one run per workspace), so a repeat resumes the same run.
    idempotencyKey(request);
    const body = ProvisionWorkspaceRequest.parse(request.body);
    const ownsTenant = await withContext(pool, { userId: a.session.userId }, (tx) =>
      tx.query(OWNS_ACTIVE_TENANT, [body.tenantId, a.session.userId]),
    );
    if (ownsTenant.rows.length === 0) throw new ForbiddenError('not an owner of the tenant to provision in');
    const { tenantId, workspaceId, ...rest } = body;
    const result = await provisionWorkspace(pool, {
      ...rest,
      tenantId,
      workspaceId,
      ownerUserId: a.session.userId,
      correlationId: request.id,
    });
    return send(reply, 200, ProvisioningStatusResponse, { workspaceId, ...result });
  });

  app.get('/v1/provisioning/workspaces/:workspaceId', async (request, reply) => {
    const a = await auth(request);
    const { workspaceId } = WorkspaceIdParams.parse(request.params);
    const { tenantId } = await requireOwnerOfWorkspace(a.session.userId, workspaceId);
    const status = await provisioningStatus(pool, {
      tenantId,
      workspaceId,
      ownerUserId: a.session.userId,
      correlationId: request.id,
    });
    return send(reply, 200, ProvisioningStatusResponse, { workspaceId, ...status });
  });

  app.post(
    '/v1/provisioning/workspaces/:workspaceId/retry',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      idempotencyKey(request);
      const { workspaceId } = WorkspaceIdParams.parse(request.params);
      const { tenantId } = await requireOwnerOfWorkspace(a.session.userId, workspaceId);
      const status = await retryProvisioning(pool, {
        tenantId,
        workspaceId,
        ownerUserId: a.session.userId,
        correlationId: request.id,
      });
      return send(reply, 200, ProvisioningStatusResponse, { workspaceId, ...status });
    },
  );

  /**
   * Onboarding offers for one tenant the caller owns (others get 403). Plans follow the provisioning
   * rules: once the tenant has a subscription only its plan can be used; before that, every plan a
   * tenant may select itself, never a platform-assigned pre-release plan. Templates are the newest
   * offered version of each, with the modules they require: `available` ones for every owner, and
   * `tested` ones as well under an active pre-release subscription (the provisioning rule).
   */
  app.get('/v1/catalog/offers', async (request, reply) => {
    const a = await auth(request);
    const { tenantId } = OffersQuery.parse(request.query);
    const rows = await withContext(pool, { userId: a.session.userId }, async (tx) => {
      const owner = await tx.query(OWNS_ACTIVE_TENANT, [tenantId, a.session.userId]);
      if (owner.rows.length === 0) return null;
      // The subscription is tenant-scoped: read it only after the ownership check passed.
      await tx.setContext({ tenantId });
      const sub = (
        await tx.query<{ plan_key: string; status: string }>(
          `SELECT plan_key, status FROM app.tenant_subscriptions WHERE tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];
      // An inactive subscription offers nothing: provisioning would refuse it (subscription_inactive).
      const plans = await tx.query<{ key: string; name: string; pre_release_allowed: boolean }>(
        sub
          ? `SELECT key, name, pre_release_allowed FROM app.plans WHERE key = $1 AND $2 = 'active'`
          : `SELECT key, name, pre_release_allowed FROM app.plans WHERE NOT pre_release_allowed ORDER BY key`,
        sub ? [sub.plan_key, sub.status] : [],
      );
      // Provisioning's rule: `tested` templates only under an active, platform-assigned
      // pre-release subscription. A tenant without a subscription never sees them.
      const preRelease = sub !== undefined && plans.rows.length === 1 && plans.rows[0]?.pre_release_allowed === true;
      const offered = `(tv.status = 'available' OR (tv.status = 'tested' AND $1::boolean))`;
      const planKeys = plans.rows.map((p) => p.key);
      const planModules = await tx.query<{ plan_key: string; module_id: string }>(
        `SELECT plan_key, module_id FROM app.plan_modules WHERE plan_key = ANY($1::text[]) ORDER BY module_id`,
        [planKeys],
      );
      const planQuotas = await tx.query<{ plan_key: string; quota_key: string; limit_value: string }>(
        `SELECT plan_key, quota_key, limit_value::text FROM app.plan_quotas WHERE plan_key = ANY($1::text[]) ORDER BY quota_key`,
        [planKeys],
      );
      const templates = await tx.query<{ template_id: string; version: string; name: string }>(
        `SELECT tv.template_id, tv.version, tv.name FROM app.template_versions tv WHERE ${offered}`,
        [preRelease],
      );
      const templateModules = await tx.query<{
        template_id: string;
        version: string;
        module_id: string;
        version_range: string;
      }>(
        `SELECT tm.template_id, tm.version, tm.module_id, tm.version_range
           FROM app.template_modules tm
           JOIN app.template_versions tv ON tv.template_id = tm.template_id AND tv.version = tm.version
          WHERE ${offered}
          ORDER BY tm.module_id`,
        [preRelease],
      );
      return { plans: plans.rows, planModules, planQuotas, templates: templates.rows, templateModules };
    });
    if (!rows) throw new ForbiddenError('not an owner of the tenant whose offers were asked for');
    const plans = rows.plans.map((p) => ({
      planKey: p.key,
      name: p.name,
      modules: rows.planModules.rows.filter((m) => m.plan_key === p.key).map((m) => m.module_id),
      quotas: rows.planQuotas.rows
        .filter((q) => q.plan_key === p.key)
        .map((q) => ({ quotaKey: q.quota_key, limit: Number(q.limit_value) })),
    }));
    const newest = new Map<string, (typeof rows.templates)[number]>();
    for (const t of rows.templates) {
      const current = newest.get(t.template_id);
      if (!current || compareVersions(t.version, current.version) > 0) newest.set(t.template_id, t);
    }
    const templates = [...newest.values()]
      .sort((x, y) => x.template_id.localeCompare(y.template_id))
      .map((t) => ({
        templateId: t.template_id,
        version: t.version,
        name: t.name,
        modules: rows.templateModules.rows
          .filter((m) => m.template_id === t.template_id && m.version === t.version)
          .map((m) => ({ moduleId: m.module_id, versionRange: m.version_range })),
      }));
    return send(reply, 200, OffersPage, { plans, templates });
  });

  /** Discovery: the newest available version of each module, for any signed-in user. */
  app.get('/v1/catalog/modules', async (request, reply) => {
    const a = await auth(request);
    const rows = await withContext(pool, { userId: a.session.userId }, (tx) =>
      tx.query<{ module_id: string; name: string; category_key: string; kind: string; version: string }>(
        `SELECT mv.module_id, mv.name, mv.category_key, m.kind, mv.version
           FROM app.module_versions mv JOIN app.modules m ON m.id = mv.module_id
          WHERE mv.status = 'available'`,
      ),
    );
    const latest = new Map<string, (typeof rows.rows)[number]>();
    for (const r of rows.rows) {
      const current = latest.get(r.module_id);
      if (!current || compareVersions(r.version, current.version) > 0) latest.set(r.module_id, r);
    }
    const items = [...latest.values()]
      .sort((x, y) => x.module_id.localeCompare(y.module_id))
      .map((r) => ({
        moduleId: r.module_id,
        name: r.name,
        category: r.category_key,
        kind: r.kind as 'horizontal' | 'vertical' | 'adapter',
        version: r.version,
        status: 'available' as const,
      }));
    return send(reply, 200, CatalogPage, { items });
  });

  /** Founder view: every module version and its status. Platform administrators only. */
  app.get('/v1/platform/catalog', async (request, reply) => {
    const a = await auth(request);
    if (!(await isPlatformAdmin(a.session.userId))) throw new ForbiddenError('platform administrators only');
    const rows = await withContext(pool, { userId: a.session.userId }, (tx) =>
      tx.query<{
        module_id: string;
        name: string;
        category_key: string;
        kind: string;
        version: string;
        status: string;
      }>(
        `SELECT mv.module_id, mv.name, mv.category_key, m.kind, mv.version, mv.status
           FROM app.module_versions mv JOIN app.modules m ON m.id = mv.module_id
          ORDER BY mv.module_id, mv.version`,
      ),
    );
    const items = rows.rows.map((r) => ({
      moduleId: r.module_id,
      name: r.name,
      category: r.category_key,
      kind: r.kind as 'horizontal' | 'vertical' | 'adapter',
      version: r.version,
      status: r.status as 'proposed' | 'in_development' | 'tested' | 'available' | 'deprecated' | 'retired',
    }));
    return send(reply, 200, PlatformCatalogPage, { items });
  });

  app.get('/v1/workspaces/:workspaceId/modules', async (request, reply) => {
    const a = await auth(request);
    const body = await inWorkspace(request, a, async (tx, actor) => {
      await getWorkspace(tx, actor);
      const rows = await tx.query<{
        module_id: string;
        module_version: string;
        status: string;
        config: Record<string, unknown>;
      }>(`SELECT module_id, module_version, status, config FROM app.module_installations ORDER BY module_id`);
      // Module configuration is administrative data: only a role that may change it sees it (R6).
      const showConfig = authorize(actor, 'workspace.update').allowed;
      return {
        items: rows.rows.map((r) => ({
          moduleId: r.module_id,
          version: r.module_version,
          status: r.status as 'installing' | 'active' | 'disabled' | 'failed' | 'retired',
          ...(showConfig ? { config: r.config } : {}),
        })),
      };
    });
    return send(reply, 200, WorkspaceModulesPage, body);
  });

  /** Module commands run as the workspace actor the server resolves; the module engine checks the role. */
  const moduleActor = (request: FastifyRequest, a: AuthenticatedRequest) =>
    inWorkspace(request, a, (_tx, actor) => Promise.resolve(actor));

  /** The command's own transaction resolves the actor again and refuses a changed one (review R2). */
  const moduleScope = (request: FastifyRequest, a: AuthenticatedRequest, actor: WorkspaceActor) =>
    memberCommandScope(
      pool,
      {
        userId: a.session.userId,
        sessionId: a.session.sessionId,
        workspaceId: actor.workspaceId,
        correlationId: request.id,
      },
      actor,
    );

  app.post(
    '/v1/workspaces/:workspaceId/modules/install',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const key = idempotencyKey(request);
      WorkspaceIdParams.parse(request.params);
      const body = InstallModulesRequest.parse(request.body);
      const actor = await moduleActor(request, a);
      const result = await installModules(moduleScope(request, a, actor), actor, {
        idempotencyKey: key,
        correlationId: request.id,
        modules: body.modules,
      });
      const changed = (result.body as { changed: string[] }).changed;
      return send(reply, 200, InstallModulesResponse, { changed, replayed: result.replayed });
    },
  );

  app.post(
    '/v1/workspaces/:workspaceId/modules/:moduleId/:action',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const key = idempotencyKey(request);
      const { moduleId, action } = ModuleActionParams.parse(request.params);
      const actor = await moduleActor(request, a);
      const result = await transitionModule(moduleScope(request, a, actor), actor, {
        idempotencyKey: key,
        correlationId: request.id,
        module: moduleId,
        action,
      });
      return send(
        reply,
        200,
        ModuleStateResponse,
        result.body as { module: string; status: 'installing' | 'active' | 'disabled' | 'failed' | 'retired' },
      );
    },
  );

  app.put(
    '/v1/workspaces/:workspaceId/modules/:moduleId/configuration',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const key = idempotencyKey(request);
      const { moduleId } = ModuleParams.parse(request.params);
      const body = ConfigureModuleRequest.parse(request.body);
      const actor = await moduleActor(request, a);
      const result = await configureModule(moduleScope(request, a, actor), actor, {
        idempotencyKey: key,
        correlationId: request.id,
        module: moduleId,
        overrides: body.overrides,
      });
      return send(
        reply,
        200,
        ConfigureModuleResponse,
        result.body as { module: string; config: Record<string, unknown> },
      );
    },
  );

  app.post(
    '/v1/workspaces/:workspaceId/modules/:moduleId/upgrade',
    { config: { rateLimit: RATE.sensitive } },
    async (request, reply) => {
      const a = await auth(request);
      const key = idempotencyKey(request);
      const { moduleId } = ModuleParams.parse(request.params);
      const body = UpgradeModuleRequest.parse(request.body);
      const actor = await moduleActor(request, a);
      const result = await upgradeModule(moduleScope(request, a, actor), actor, {
        idempotencyKey: key,
        correlationId: request.id,
        module: moduleId,
        toVersion: body.toVersion,
      });
      return send(
        reply,
        200,
        UpgradeModuleResponse,
        result.body as { module: string; version: string; removedOverrides: string[] },
      );
    },
  );

  return app;
}
