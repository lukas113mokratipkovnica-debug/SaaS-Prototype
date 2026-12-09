import type { AppConfig } from './env.js';

const REDACTED = '***';

/** Return the URL with any password replaced, safe for logs. Invalid input is fully redacted. */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.password !== '') url.password = REDACTED;
    return url.toString();
  } catch {
    return REDACTED;
  }
}

/** A log-safe summary of the configuration (no credentials). */
export function describeConfig(config: AppConfig): Record<string, string | number | boolean> {
  return {
    APP_ENV: config.APP_ENV,
    NODE_ENV: config.NODE_ENV,
    LOG_LEVEL: config.LOG_LEVEL,
    API_PORT: config.API_PORT,
    DATABASE_URL: redactUrl(config.DATABASE_URL),
    DATABASE_MIGRATION_URL_SET: config.DATABASE_MIGRATION_URL !== undefined,
  };
}
