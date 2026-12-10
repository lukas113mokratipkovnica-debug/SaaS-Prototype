import { z } from 'zod';

/**
 * Runtime configuration for API and worker processes.
 *
 * Design rules (see docs/SECURITY.md):
 * - Fail fast at startup: an invalid configuration never produces a half-working process.
 * - Error messages name variables, never values, so they are safe to log.
 * - Each database URL must name its exact role: the API connects as `app_runtime`, the worker as
 *   `app_worker`, migrations run as `app_migrator`. None of them owns what it reads at run time.
 * - Database URLs are checked with the same rules node-postgres uses to parse them, so the role
 *   validated here is the role that connects (no `?user=` or `?host=` overrides).
 */

export const APP_ENVIRONMENTS = ['local', 'test', 'ci', 'staging', 'production'] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

const DEPLOYED: readonly AppEnvironment[] = ['staging', 'production'];

/** The only role each database URL may use. */
export const DATABASE_ROLES = {
  DATABASE_URL: 'app_runtime',
  DATABASE_WORKER_URL: 'app_worker',
  DATABASE_MIGRATION_URL: 'app_migrator',
} as const;
type DatabaseVariable = keyof typeof DATABASE_ROLES;

/** Query parameters a database URL may carry. Anything else (user, host, options, ...) is rejected. */
const ALLOWED_QUERY_KEYS = new Set([
  'sslmode',
  'sslrootcert',
  'sslcert',
  'sslkey',
  'application_name',
  'connect_timeout',
]);
const SSL_MODES = new Set(['disable', 'prefer', 'require', 'verify-ca', 'verify-full']);

/** True for hosts that resolve to this machine. */
/**
 * True only for an address that listens on loopback alone. Stricter than isLoopbackHost: as a
 * bind address, 0.0.0.0, :: and the empty host mean every interface, not this machine.
 */
export function isLoopbackBindAddress(address: string): boolean {
  const host = address.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  return (
    host === '' ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '::' ||
    /^127(\.\d{1,3}){3}$/.test(host)
  );
}

export interface ParsedDatabaseUrl {
  user: string;
  host: string;
  database: string;
  sslmode: string | null;
}

/**
 * Parse a postgres URL the way node-postgres does, refusing anything whose meaning could differ
 * between this check and the driver. Returns a list of problems instead of throwing.
 */
export function parseDatabaseUrl(value: string): ParsedDatabaseUrl | { problems: string[] } {
  // node-postgres re-encodes strings with spaces or malformed percent escapes before parsing.
  if (/\s/.test(value) || /%(?![0-9a-f]{2})/i.test(value)) {
    return { problems: ['must not contain whitespace or malformed percent escapes'] };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { problems: ['must be a valid postgres:// or postgresql:// URL'] };
  }
  const problems: string[] = [];
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    problems.push('must be a postgres:// or postgresql:// URL');
  }
  const keys = [...url.searchParams.keys()];
  for (const key of new Set(keys)) {
    if (!ALLOWED_QUERY_KEYS.has(key)) problems.push(`query parameter "${key}" is not allowed`);
    else if (keys.filter((k) => k === key).length > 1) problems.push(`query parameter "${key}" is repeated`);
  }
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode !== null && !SSL_MODES.has(sslmode))
    problems.push('sslmode must be a libpq mode (disable … verify-full)');
  if (url.hash !== '') problems.push('must not have a fragment');
  let user = '';
  let database = '';
  try {
    user = decodeURIComponent(url.username);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {
    problems.push('has an undecodable user name or database');
  }
  if (database === '' || database.includes('/')) problems.push('must name exactly one database');
  if (problems.length > 0) return { problems };
  return { user, host: url.hostname, database, sslmode };
}

const appEnv = z.enum(APP_ENVIRONMENTS, {
  error: (issue) => (issue.input === undefined ? 'is required' : `must be one of ${APP_ENVIRONMENTS.join(', ')}`),
});

const envSchema = z
  .object({
    APP_ENV: appEnv,
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z.string(),
    DATABASE_WORKER_URL: z.string().optional(),
    DATABASE_MIGRATION_URL: z.string().optional(),
    // Logical fault domain of a worker (F5). Real zones arrive with F8; locally one zone.
    WORKER_ZONE: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, 'must be a lowercase zone name')
      .default('local'),
    // F5 incident intake on the worker (Alertmanager webhook). Unset: the intake does not listen.
    // A secret: never logged (describeConfig reports only whether it is set).
    ALERT_WEBHOOK_TOKEN: z.string().min(32, 'must be at least 32 characters').optional(),
    // F5 metrics on the worker (Prometheus scrape of GET /metrics). Unset: the route does not exist.
    // A secret, distinct from ALERT_WEBHOOK_TOKEN so the scraper cannot write incidents.
    METRICS_TOKEN: z.string().min(32, 'must be at least 32 characters').optional(),
    WORKER_HTTP_HOST: z.string().min(1).default('127.0.0.1'),
    WORKER_HTTP_PORT: z.coerce.number().int().min(1).max(65_535).default(3100),
  })
  .superRefine((env, ctx) => {
    const deployed = DEPLOYED.includes(env.APP_ENV);
    const issue = (path: string, message: string) => {
      ctx.addIssue({ code: 'custom', path: [path], message });
    };

    for (const variable of Object.keys(DATABASE_ROLES) as DatabaseVariable[]) {
      const value = env[variable];
      if (value === undefined) continue;
      const parsed = parseDatabaseUrl(value);
      if ('problems' in parsed) {
        for (const problem of parsed.problems) issue(variable, problem);
        continue;
      }
      const role = DATABASE_ROLES[variable];
      if (parsed.user !== role) issue(variable, `must connect as the ${role} role`);
      if (!deployed) continue;
      if (variable === 'DATABASE_MIGRATION_URL') {
        issue(variable, 'must not be present in a deployed service process; run migrations as a separate job');
      }
      if (parsed.sslmode !== 'verify-full') issue(variable, 'must set sslmode=verify-full in deployed environments');
      if (isLoopbackHost(parsed.host)) issue(variable, 'must not point to a loopback host in deployed environments');
    }

    if (deployed && env.NODE_ENV !== 'production') {
      issue('NODE_ENV', `must be "production" when APP_ENV=${env.APP_ENV}`);
    }

    // The worker's internal server (incident intake, metrics). One token per route, so the
    // scraper can never write incidents; and plain HTTP, so in a deployed environment it stays on
    // loopback and a TLS proxy in front of it is the only way in from the network.
    if (env.ALERT_WEBHOOK_TOKEN !== undefined && env.ALERT_WEBHOOK_TOKEN === env.METRICS_TOKEN) {
      issue('METRICS_TOKEN', 'must differ from ALERT_WEBHOOK_TOKEN');
    }
    const serves = env.ALERT_WEBHOOK_TOKEN !== undefined || env.METRICS_TOKEN !== undefined;
    if (deployed && serves && !isLoopbackBindAddress(env.WORKER_HTTP_HOST)) {
      issue(
        'WORKER_HTTP_HOST',
        'must be a loopback address in deployed environments; the internal server has no TLS, so put a TLS proxy in front of it',
      );
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  readonly variables: readonly string[];

  constructor(problems: readonly { variable: string; message: string }[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p.variable}: ${p.message}`).join('\n')}`);
    this.name = 'ConfigError';
    this.variables = [...new Set(problems.map((p) => p.variable))];
  }
}

export interface LoadConfigOptions {
  /** Optional variables this process cannot run without (for example the worker's DATABASE_WORKER_URL). */
  require?: readonly ('DATABASE_WORKER_URL' | 'DATABASE_MIGRATION_URL')[];
}

/** Parse and validate configuration. Throws ConfigError (value-free message) on failure. */
export function loadConfig(
  source: Readonly<Record<string, string | undefined>> = process.env,
  options: LoadConfigOptions = {},
): AppConfig {
  // Treat empty strings as unset so that `.env.example`-style blank lines fail clearly.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const result = envSchema.safeParse(cleaned);
  const problems = result.success
    ? []
    : result.error.issues.map((issue) => ({
        variable: issue.path.map(String).join('.') || '(root)',
        message: issue.code === 'invalid_type' && issue.input === undefined ? 'is required' : issue.message,
      }));
  for (const variable of options.require ?? []) {
    if (cleaned[variable] === undefined) problems.push({ variable, message: 'is required by this process' });
  }
  if (!result.success || problems.length > 0) throw new ConfigError(problems);
  return result.data;
}
