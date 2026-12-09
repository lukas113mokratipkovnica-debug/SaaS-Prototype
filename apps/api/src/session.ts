import { resolveSession, verifyCsrfToken, type ActiveSession } from '@saas/identity';
import type { Pool } from '@saas/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from './errors.js';

/** Cookie names. `__Host-` pins the cookie to this host and path `/` and requires Secure. */
export function cookieNames(secure: boolean): { session: string; login: string } {
  return secure ? { session: '__Host-session', login: '__Host-login' } : { session: 'session', login: 'login' };
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface SessionGuardOptions {
  pool: Pool;
  secure: boolean;
  /** Origins allowed to send state-changing requests (the web app and the API itself). */
  allowedOrigins: ReadonlySet<string>;
}

export interface AuthenticatedRequest {
  session: ActiveSession;
  token: string;
}

/**
 * Resolve the session from its cookie; for state-changing methods also enforce CSRF defenses:
 * a same-site Fetch Metadata / Origin check and the per-session CSRF token (synchronizer pattern,
 * HMAC of the session token). Throws 401 / 403; never trusts identity from headers or bodies.
 */
export async function requireSession(
  options: SessionGuardOptions,
  request: FastifyRequest,
): Promise<AuthenticatedRequest> {
  const token = request.cookies[cookieNames(options.secure).session];
  if (token === undefined || token === '') throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
  if (UNSAFE_METHODS.has(request.method)) assertSameOriginRequest(options, request, token);
  const session = await resolveSession(options.pool, token);
  if (!session) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
  return { session, token };
}

function assertSameOriginRequest(options: SessionGuardOptions, request: FastifyRequest, token: string): void {
  const site = request.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'same-site' && site !== 'none') {
    throw new HttpError(403, 'csrf_failed', 'Cross-site request refused.');
  }
  const origin = request.headers.origin;
  if (origin !== undefined && !options.allowedOrigins.has(origin)) {
    throw new HttpError(403, 'csrf_failed', 'Cross-site request refused.');
  }
  if (!verifyCsrfToken(token, request.headers['x-csrf-token'])) {
    throw new HttpError(403, 'csrf_failed', 'Missing or invalid CSRF token.');
  }
}

export function setSessionCookie(reply: FastifyReply, secure: boolean, token: string, expiresAt: Date): void {
  reply.setCookie(cookieNames(secure).session, token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  reply.clearCookie(cookieNames(secure).session, { httpOnly: true, secure, sameSite: 'lax', path: '/' });
}
