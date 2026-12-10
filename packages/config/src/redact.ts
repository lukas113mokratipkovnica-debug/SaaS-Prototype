import type { AppConfig } from './env.js';

const REDACTED = '***';
/** Query parameters whose values are safe to log. All others (file paths, unknown keys) are redacted. */
const LOGGABLE_QUERY_KEYS = new Set(['sslmode', 'application_name', 'connect_timeout']);

/** Return the URL with its password and sensitive query values replaced, safe for logs. Invalid input is fully redacted. */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.password !== '') url.password = REDACTED;
    for (const key of new Set(url.searchParams.keys())) {
      if (!LOGGABLE_QUERY_KEYS.has(key)) url.searchParams.set(key, REDACTED);
    }
    url.hash = '';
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
    DATABASE_WORKER_URL_SET: config.DATABASE_WORKER_URL !== undefined,
    DATABASE_MIGRATION_URL_SET: config.DATABASE_MIGRATION_URL !== undefined,
    ALERT_WEBHOOK_TOKEN_SET: config.ALERT_WEBHOOK_TOKEN !== undefined,
    METRICS_TOKEN_SET: config.METRICS_TOKEN !== undefined,
    WORKER_HTTP_HOST: config.WORKER_HTTP_HOST,
    WORKER_HTTP_PORT: config.WORKER_HTTP_PORT,
  };
}
