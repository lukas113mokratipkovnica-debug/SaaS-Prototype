import { ConfigError } from '@saas/config';
import { describe, expect, it } from 'vitest';
import { allowInsecureIssuer, loadApiConfig } from './config.js';

const local = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgres://app_runtime:pw@127.0.0.1:5432/saas_dev?sslmode=disable',
  API_PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
  WEB_ORIGIN: 'http://127.0.0.1:3001',
  OIDC_ISSUER: 'http://127.0.0.1:4000',
  OIDC_CLIENT_ID: 'saas-local',
};

const deployed = {
  APP_ENV: 'production',
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://app_runtime:pw@db.internal.example:5432/saas?sslmode=verify-full',
  API_PUBLIC_ORIGIN: 'https://api.example.com',
  WEB_ORIGIN: 'https://app.example.com',
  OIDC_ISSUER: 'https://login.example.com',
  OIDC_CLIENT_ID: 'saas',
  OIDC_CLIENT_SECRET: 'x'.repeat(32),
};

function without(source: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(source).filter(([key]) => key !== name));
}

function problems(source: Record<string, string>): readonly string[] {
  try {
    loadApiConfig(source);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.variables;
    throw error;
  }
}

describe('API configuration', () => {
  it('accepts a loopback development setup with plain-http cookies and issuer', () => {
    const config = loadApiConfig(local);
    expect(config.cookieSecure).toBe(false);
    expect(config.API_HOST).toBe('127.0.0.1');
    expect(allowInsecureIssuer(config)).toBe(true);
  });

  it('accepts a deployed https setup with secure cookies', () => {
    const config = loadApiConfig(deployed);
    expect(config.cookieSecure).toBe(true);
    expect(allowInsecureIssuer(config)).toBe(false);
  });

  it('requires https, non-loopback origins and a client secret when deployed', () => {
    expect(problems({ ...deployed, OIDC_ISSUER: 'http://login.example.com' })).toContain('OIDC_ISSUER');
    expect(problems({ ...deployed, WEB_ORIGIN: 'https://localhost' })).toContain('WEB_ORIGIN');
    expect(problems(without(deployed, 'OIDC_CLIENT_SECRET'))).toContain('OIDC_CLIENT_SECRET');
  });

  it('allows plain http only to a loopback issuer outside deployments', () => {
    expect(problems({ ...local, OIDC_ISSUER: 'http://idp.example.com' })).toContain('OIDC_ISSUER');
  });

  it('accepts origins only, never paths or credentials', () => {
    expect(problems({ ...local, WEB_ORIGIN: 'http://127.0.0.1:3001/app' })).toContain('WEB_ORIGIN');
    expect(problems({ ...local, WEB_ORIGIN: 'http://user@127.0.0.1:3001' })).toContain('WEB_ORIGIN');
    expect(problems({ ...local, API_PUBLIC_ORIGIN: 'not a url' })).toContain('API_PUBLIC_ORIGIN');
  });

  it('reports missing variables by name without values', () => {
    expect(() => loadApiConfig(without(local, 'OIDC_CLIENT_ID'))).toThrow(/OIDC_CLIENT_ID: is required/);
  });
});
