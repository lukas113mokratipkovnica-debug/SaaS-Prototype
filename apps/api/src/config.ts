import { ConfigError, isLoopbackHost, loadConfig, type AppConfig } from '@saas/config';
import { z } from 'zod';

/**
 * API process configuration: the shared runtime configuration plus the API's own variables.
 * Fails fast with variable names only, never values.
 */

const DEPLOYED = new Set(['staging', 'production']);

const origin = z
  .url()
  .transform((value) => new URL(value))
  .refine((url) => url.pathname === '/' && url.search === '' && url.hash === '' && url.username === '', {
    error: 'must be an origin (scheme, host and optional port only)',
  })
  .transform((url) => url.origin);

const apiSchema = z.object({
  API_HOST: z.string().min(1).default('127.0.0.1'),
  /** Origin under which browsers reach the API; the OIDC redirect URI is derived from it. */
  API_PUBLIC_ORIGIN: origin,
  /** Origin of the web application: the only cross-origin source allowed for state-changing requests. */
  WEB_ORIGIN: origin,
  OIDC_ISSUER: z.url(),
  OIDC_CLIENT_ID: z.string().min(1).max(200),
  /** Confidential client secret. Optional locally (public client with PKCE), required when deployed. */
  OIDC_CLIENT_SECRET: z.string().min(16).max(500).optional(),
  /** Number of trusted reverse-proxy hops in front of the API (0 = connect directly). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export type ApiConfig = AppConfig & z.infer<typeof apiSchema> & { cookieSecure: boolean };

export function loadApiConfig(source: Readonly<Record<string, string | undefined>> = process.env): ApiConfig {
  const base = loadConfig(source);
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = apiSchema.safeParse(cleaned);
  const problems = parsed.success
    ? []
    : parsed.error.issues.map((issue) => ({
        variable: issue.path.map(String).join('.') || '(root)',
        message: issue.code === 'invalid_type' && issue.input === undefined ? 'is required' : issue.message,
      }));
  if (!parsed.success) throw new ConfigError(problems);
  const api = parsed.data;
  const deployed = DEPLOYED.has(base.APP_ENV);
  const issuer = new URL(api.OIDC_ISSUER);
  const publicOrigin = new URL(api.API_PUBLIC_ORIGIN);
  const webOrigin = new URL(api.WEB_ORIGIN);
  if (deployed) {
    for (const [variable, url] of [
      ['OIDC_ISSUER', issuer],
      ['API_PUBLIC_ORIGIN', publicOrigin],
      ['WEB_ORIGIN', webOrigin],
    ] as const) {
      if (url.protocol !== 'https:') problems.push({ variable, message: 'must use https in deployed environments' });
      if (isLoopbackHost(url.hostname)) {
        problems.push({ variable, message: 'must not point to a loopback host in deployed environments' });
      }
    }
    if (api.OIDC_CLIENT_SECRET === undefined) {
      problems.push({ variable: 'OIDC_CLIENT_SECRET', message: 'is required in deployed environments' });
    }
  } else if (issuer.protocol === 'http:' && !isLoopbackHost(issuer.hostname)) {
    problems.push({ variable: 'OIDC_ISSUER', message: 'plain http is allowed only for a loopback issuer' });
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return { ...base, ...api, cookieSecure: publicOrigin.protocol === 'https:' };
}

/** Plain http to the issuer is allowed only for a loopback issuer outside deployed environments. */
export function allowInsecureIssuer(config: Pick<ApiConfig, 'APP_ENV' | 'OIDC_ISSUER'>): boolean {
  const issuer = new URL(config.OIDC_ISSUER);
  return !DEPLOYED.has(config.APP_ENV) && issuer.protocol === 'http:' && isLoopbackHost(issuer.hostname);
}
