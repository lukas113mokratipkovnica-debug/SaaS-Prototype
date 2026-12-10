import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { recordSecurityEvent } from '@saas/audit';
import type { Pool } from '@saas/db';
import { withContext } from '@saas/db';

/**
 * Identity (ADR-0014): users linked to verified OIDC (issuer, subject) pairs, never by e-mail, and
 * server-side sessions. The browser holds an opaque random token; the database stores only its
 * SHA-256. CSRF tokens are derived from the session token, so they need no extra secret and die
 * with the session.
 */

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 256-bit random token, base64url. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export function isWellFormedToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value);
}

export function csrfTokenFor(sessionToken: string): string {
  return createHmac('sha256', sessionToken).update('csrf.v1').digest('base64url');
}

export function verifyCsrfToken(sessionToken: string, presented: unknown): boolean {
  if (typeof presented !== 'string' || presented.length > 100) return false;
  const expected = Buffer.from(csrfTokenFor(sessionToken));
  const actual = Buffer.from(presented);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface VerifiedLogin {
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  authTime: Date;
  acr: string | null;
  amr: string[];
}

export type LoginResult = { ok: true; userId: string; created: boolean } | { ok: false; reason: 'user_deactivated' };

/** Find or create the user for a verified OIDC login. Never links an existing user by e-mail. */
export async function provisionUser(pool: Pool, login: VerifiedLogin, correlationId: string): Promise<LoginResult> {
  return withContext(pool, { authIssuer: login.issuer, authSubject: login.subject }, async (tx) => {
    const existing = await tx.query<{ user_id: string; status: string }>(
      `SELECT ui.user_id, u.status FROM app.user_identities ui JOIN app.users u ON u.id = ui.user_id
        WHERE ui.issuer = $1 AND ui.subject = $2`,
      [login.issuer, login.subject],
    );
    const found = existing.rows[0];
    if (found) {
      await tx.setContext({ userId: found.user_id });
      if (found.status !== 'active') {
        await recordSecurityEvent(tx, {
          userId: found.user_id,
          eventType: 'auth.login',
          outcome: 'denied',
          correlationId,
          metadata: { reason: 'user_deactivated' },
        });
        return { ok: false, reason: 'user_deactivated' };
      }
      await tx.query(`UPDATE app.user_identities SET last_login_at = now() WHERE issuer = $1 AND subject = $2`, [
        login.issuer,
        login.subject,
      ]);
      if (login.email !== null) {
        await tx.query(
          `UPDATE app.users SET email = $2, email_verified = $3, updated_at = now(), version = version + 1
            WHERE id = $1 AND (email IS DISTINCT FROM $2 OR email_verified IS DISTINCT FROM $3)`,
          [found.user_id, login.email, login.emailVerified],
        );
      } else {
        // The IdP no longer asserts a usable e-mail. A stored address stops counting as verified, so
        // it cannot accept invitations or pass the verified-e-mail gate on a stale claim (review S1).
        await tx.query(
          `UPDATE app.users SET email_verified = false, updated_at = now(), version = version + 1
            WHERE id = $1 AND email_verified`,
          [found.user_id],
        );
      }
      await recordSecurityEvent(tx, {
        userId: found.user_id,
        eventType: 'auth.login',
        outcome: 'success',
        correlationId,
      });
      return { ok: true, userId: found.user_id, created: false };
    }
    const userId = randomUUID();
    const displayName = (login.name ?? login.email ?? 'User').slice(0, 200) || 'User';
    await tx.query(
      `INSERT INTO app.users (id, kind, display_name, email, email_verified) VALUES ($1, 'human', $2, $3, $4)`,
      [userId, displayName, login.email, login.emailVerified],
    );
    await tx.query(
      `INSERT INTO app.user_identities (issuer, subject, user_id, last_login_at) VALUES ($1, $2, $3, now())`,
      [login.issuer, login.subject, userId],
    );
    await tx.setContext({ userId });
    await recordSecurityEvent(tx, {
      userId,
      eventType: 'auth.login',
      outcome: 'success',
      correlationId,
      metadata: { first_login: true },
    });
    return { ok: true, userId, created: true };
  });
}

export interface SessionPolicy {
  idleMinutes: number;
  absoluteHours: number;
}

export const DEFAULT_SESSION_POLICY: SessionPolicy = { idleMinutes: 30, absoluteHours: 12 };

export interface NewSession {
  token: string;
  sessionId: string;
  csrfToken: string;
  absoluteExpiresAt: Date;
}

export async function createSession(
  pool: Pool,
  input: { userId: string; login: VerifiedLogin },
  policy: SessionPolicy = DEFAULT_SESSION_POLICY,
): Promise<NewSession> {
  const token = newToken();
  const sessionId = randomUUID();
  const { rows } = await withContext(pool, { userId: input.userId }, (tx) =>
    tx.query<{ absolute_expires_at: Date }>(
      `INSERT INTO app.sessions (id, user_id, token_hash, issuer, auth_time, acr, amr, idle_expires_at, absolute_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8), now() + make_interval(hours => $9))
       RETURNING absolute_expires_at`,
      [
        sessionId,
        input.userId,
        sha256Hex(token),
        input.login.issuer,
        input.login.authTime,
        input.login.acr,
        input.login.amr,
        policy.idleMinutes,
        policy.absoluteHours,
      ],
    ),
  );
  const absoluteExpiresAt = rows[0]?.absolute_expires_at;
  if (!absoluteExpiresAt) throw new Error('session insert returned no row');
  return { token, sessionId, csrfToken: csrfTokenFor(token), absoluteExpiresAt };
}

export interface ActiveSession {
  sessionId: string;
  userId: string;
  issuer: string;
  authTime: Date;
  amr: string[];
  isPlatformAdmin: boolean;
  displayName: string;
  email: string | null;
  emailVerified: boolean;
}

interface SessionRow {
  id: string;
  user_id: string;
  issuer: string;
  auth_time: Date;
  amr: string[];
  revoked_at: Date | null;
  idle_expired: boolean;
  absolute_expired: boolean;
  touch: boolean;
}

/**
 * Resolve a session token to its user. Returns null for unknown, revoked or expired sessions and
 * for deactivated users. Slides the idle expiry (at most once a minute) up to the absolute expiry.
 */
export async function resolveSession(
  pool: Pool,
  token: string,
  policy: SessionPolicy = DEFAULT_SESSION_POLICY,
): Promise<ActiveSession | null> {
  if (!isWellFormedToken(token)) return null;
  const tokenHash = sha256Hex(token);
  return withContext(pool, { sessionTokenHash: tokenHash }, async (tx) => {
    const { rows } = await tx.query<SessionRow>(
      `SELECT id, user_id, issuer, auth_time, amr, revoked_at,
              idle_expires_at <= now() AS idle_expired, absolute_expires_at <= now() AS absolute_expired,
              last_seen_at < now() - interval '1 minute' AS touch
         FROM app.sessions WHERE token_hash = $1`,
      [tokenHash],
    );
    const s = rows[0];
    if (!s || s.revoked_at !== null || s.idle_expired || s.absolute_expired) return null;
    await tx.setContext({ userId: s.user_id });
    const user = await tx.query<{
      status: string;
      display_name: string;
      email: string | null;
      email_verified: boolean;
    }>(`SELECT status, display_name, email, email_verified FROM app.users WHERE id = $1`, [s.user_id]);
    const u = user.rows[0];
    if (!u || u.status !== 'active') return null;
    if (s.touch) {
      await tx.query(
        `UPDATE app.sessions
            SET last_seen_at = now(),
                idle_expires_at = least(now() + make_interval(mins => $2), absolute_expires_at)
          WHERE id = $1`,
        [s.id, policy.idleMinutes],
      );
    }
    const admin = await tx.query(
      `SELECT 1 FROM app.platform_role_bindings WHERE user_id = $1 AND role_key = 'platform_admin' AND revoked_at IS NULL`,
      [s.user_id],
    );
    return {
      sessionId: s.id,
      userId: s.user_id,
      issuer: s.issuer,
      authTime: s.auth_time,
      amr: s.amr,
      isPlatformAdmin: admin.rowCount === 1,
      displayName: u.display_name,
      email: u.email,
      emailVerified: u.email_verified,
    };
  });
}

export type RevokeReason = 'logout' | 'revoke_all' | 'user_deactivated' | 'security';

/** Revoke one session by token (logout). Idempotent. */
/** Revoke one session by its token. Returns the session's user, or null if nothing was revoked. */
export async function revokeSession(pool: Pool, token: string, correlationId: string): Promise<string | null> {
  if (!isWellFormedToken(token)) return null;
  const tokenHash = sha256Hex(token);
  return withContext(pool, { sessionTokenHash: tokenHash }, async (tx) => {
    const { rows } = await tx.query<{ user_id: string }>(
      `UPDATE app.sessions SET revoked_at = now(), revoked_reason = 'logout'
        WHERE token_hash = $1 AND revoked_at IS NULL RETURNING user_id`,
      [tokenHash],
    );
    const userId = rows[0]?.user_id;
    if (userId) {
      await tx.setContext({ userId });
      await recordSecurityEvent(tx, { userId, eventType: 'auth.logout', outcome: 'success', correlationId });
    }
    return userId ?? null;
  });
}

/** Revoke every active session of a user. Returns the number revoked. */
export async function revokeAllSessions(
  pool: Pool,
  userId: string,
  reason: RevokeReason,
  correlationId: string,
): Promise<number> {
  return withContext(pool, { userId }, async (tx) => {
    const r = await tx.query(
      `UPDATE app.sessions SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId, reason],
    );
    await recordSecurityEvent(tx, {
      userId,
      eventType: 'auth.sessions_revoked',
      outcome: 'success',
      correlationId,
      metadata: { count: r.rowCount ?? 0, reason },
    });
    return r.rowCount ?? 0;
  });
}

/**
 * Only `mfa` (RFC 8176: multiple-factor authentication) counts. A single method such as `otp`,
 * `pin`, `sms` or `fpt` says nothing about a second factor on its own, and IdPs differ in what
 * they report; accepting more needs an explicit, per-IdP decision (OD-3).
 */
const MFA_METHODS = new Set(['mfa']);

/** Largest tolerated difference between the IdP's clock and ours for auth_time. */
const MFA_CLOCK_SKEW_MS = 60_000;

/**
 * Step-up check for privileged actions: the session's authentication used a second factor and is
 * recent. With the dev IdP this never passes, which is the intended fail-closed state (ADR-0014).
 */
export function hasRecentMfa(
  session: Pick<ActiveSession, 'amr' | 'authTime'>,
  maxAgeMinutes = 15,
  now = new Date(),
): boolean {
  // An auth_time in the future (a skewed or misbehaving IdP) would otherwise count as recent for the
  // session's whole life; only a small clock skew is tolerated (review S4).
  const age = now.getTime() - session.authTime.getTime();
  const recent = age >= -MFA_CLOCK_SKEW_MS && age <= maxAgeMinutes * 60_000;
  return recent && session.amr.some((m) => MFA_METHODS.has(m));
}
