import type { VerifiedLogin } from '@saas/identity';
import * as client from 'openid-client';
import { z } from 'zod';

/**
 * OpenID Connect authorization code flow with PKCE (S256), state and nonce (ADR-0014). The token
 * response and ID token are validated by openid-client; only the verified claims leave this module.
 */

export interface OidcSettings {
  issuer: URL;
  clientId: string;
  clientSecret?: string | undefined;
  redirectUri: string;
  /** Plain http to the issuer; true only for a loopback issuer outside deployed environments. */
  allowInsecure: boolean;
}

/** Per-login secrets held by the browser in a short-lived HttpOnly cookie. */
export const LoginTransaction = z.strictObject({
  state: z.string().min(32).max(128),
  nonce: z.string().min(32).max(128),
  verifier: z.string().min(43).max(128),
});
export type LoginTransaction = z.infer<typeof LoginTransaction>;

export function encodeTransaction(tx: LoginTransaction): string {
  return Buffer.from(JSON.stringify(tx)).toString('base64url');
}

export function decodeTransaction(value: string | undefined): LoginTransaction | null {
  if (value === undefined || value.length > 1024) return null;
  try {
    const parsed = LoginTransaction.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export class LoginFailedError extends Error {
  constructor(readonly reason: string) {
    super('login failed');
    this.name = 'LoginFailedError';
  }
}

export interface OidcLogin {
  begin(): Promise<{ url: URL; transaction: LoginTransaction }>;
  complete(callbackUrl: URL, transaction: LoginTransaction): Promise<VerifiedLogin>;
}

const optionalString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function createOidcLogin(settings: OidcSettings): OidcLogin {
  let configuration: Promise<client.Configuration> | undefined;
  const configure = (): Promise<client.Configuration> => {
    configuration ??= client
      .discovery(
        settings.issuer,
        settings.clientId,
        // `require_auth_time`: the ID token must carry `auth_time`. Without it a single-sign-on
        // session at the IdP would look like a fresh authentication (`iat`), which the MFA
        // step-up for privileged actions relies on.
        {
          require_auth_time: true,
          ...(settings.clientSecret === undefined ? {} : { client_secret: settings.clientSecret }),
        },
        settings.clientSecret === undefined ? client.None() : client.ClientSecretPost(settings.clientSecret),
        {
          timeout: 10,
          // Loopback dev IdP only; the config refuses plain http for any other issuer (config.ts).
          // eslint-disable-next-line @typescript-eslint/no-deprecated
          ...(settings.allowInsecure ? { execute: [client.allowInsecureRequests] } : {}),
        },
      )
      .catch((error: unknown) => {
        // Retry discovery on the next login instead of caching the failure.
        configuration = undefined;
        throw error;
      });
    return configuration;
  };

  return {
    async begin() {
      const config = await configure();
      const transaction: LoginTransaction = {
        state: client.randomState(),
        nonce: client.randomNonce(),
        verifier: client.randomPKCECodeVerifier(),
      };
      const url = client.buildAuthorizationUrl(config, {
        redirect_uri: settings.redirectUri,
        scope: 'openid email profile',
        response_type: 'code',
        code_challenge: await client.calculatePKCECodeChallenge(transaction.verifier),
        code_challenge_method: 'S256',
        state: transaction.state,
        nonce: transaction.nonce,
      });
      return { url, transaction };
    },

    async complete(callbackUrl, transaction) {
      const config = await configure();
      let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
      try {
        tokens = await client.authorizationCodeGrant(config, callbackUrl, {
          pkceCodeVerifier: transaction.verifier,
          expectedState: transaction.state,
          expectedNonce: transaction.nonce,
          idTokenExpected: true,
        });
      } catch (error) {
        const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'token exchange failed';
        throw new LoginFailedError(reason.slice(0, 300));
      }
      const claims = tokens.claims();
      if (!claims) throw new LoginFailedError('no id token');
      // Profile claims may be only at the UserInfo endpoint (OIDC Core 5.4). The `sub` there must
      // equal the ID token's `sub`; openid-client enforces that.
      let profile: Record<string, unknown> = claims;
      if (claims.email === undefined && typeof tokens.access_token === 'string') {
        try {
          profile = { ...(await client.fetchUserInfo(config, tokens.access_token, claims.sub)) };
        } catch (error) {
          const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'userinfo failed';
          throw new LoginFailedError(reason.slice(0, 300));
        }
      }
      const authTimeSeconds = claims.auth_time;
      if (typeof authTimeSeconds !== 'number') throw new LoginFailedError('ID token without auth_time');
      const email = optionalString(profile.email);
      const amr = Array.isArray(claims.amr) ? claims.amr.filter((m): m is string => typeof m === 'string') : [];
      return {
        issuer: claims.iss,
        subject: claims.sub,
        email: email !== null && email.length <= 320 ? email.toLowerCase() : null,
        emailVerified: email !== null && profile.email_verified === true,
        name: optionalString(profile.name),
        authTime: new Date(authTimeSeconds * 1000),
        acr: optionalString(claims.acr),
        amr,
      };
    },
  };
}
