import { z } from 'zod';

/**
 * Runtime configuration for API and worker processes.
 *
 * Design rules (see docs/SECURITY.md):
 * - Fail fast at startup: an invalid configuration never produces a half-working process.
 * - Error messages name variables, never values, so they are safe to log.
 * - The runtime process connects as the non-owner `app_runtime` role; migrator
 *   credentials are not part of runtime configuration in deployed environments.
 */

export const APP_ENVIRONMENTS = ['local', 'test', 'ci', 'staging', 'production'] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

const DEPLOYED: readonly AppEnvironment[] = ['staging', 'production'];
const SUPERUSER_NAMES = new Set(['postgres', 'root', 'admin', 'rdsadmin', 'azure_superuser']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// or postgresql:// URL' });

const envSchema = z
  .object({
    APP_ENV: z.enum(APP_ENVIRONMENTS).default('local'),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: postgresUrl,
    DATABASE_MIGRATION_URL: postgresUrl.optional(),
  })
  .superRefine((env, ctx) => {
    const runtime = new URL(env.DATABASE_URL);
    const runtimeUser = decodeURIComponent(runtime.username);

    if (runtimeUser === '' || SUPERUSER_NAMES.has(runtimeUser)) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'must name the least-privilege runtime role (not empty, not a superuser account)',
      });
    }

    if (env.DATABASE_MIGRATION_URL !== undefined) {
      const migrator = new URL(env.DATABASE_MIGRATION_URL);
      if (decodeURIComponent(migrator.username) === runtimeUser) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_MIGRATION_URL'],
          message: 'must use a different role than DATABASE_URL (runtime role must not own schema objects)',
        });
      }
    }

    if (DEPLOYED.includes(env.APP_ENV)) {
      if (env.NODE_ENV !== 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['NODE_ENV'],
          message: `must be "production" when APP_ENV=${env.APP_ENV}`,
        });
      }
      const sslmode = runtime.searchParams.get('sslmode');
      if (sslmode !== 'require' && sslmode !== 'verify-full' && sslmode !== 'verify-ca') {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'must set sslmode=require, verify-ca or verify-full in deployed environments',
        });
      }
      if (LOCAL_HOSTS.has(runtime.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'must not point to localhost in deployed environments',
        });
      }
      if (env.DATABASE_MIGRATION_URL !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_MIGRATION_URL'],
          message: 'must not be present in a deployed runtime process; run migrations as a separate job',
        });
      }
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

/** Parse and validate configuration. Throws ConfigError (value-free message) on failure. */
export function loadConfig(source: Readonly<Record<string, string | undefined>> = process.env): AppConfig {
  // Treat empty strings as unset so that `.env.example`-style blank lines fail clearly.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => ({
        variable: issue.path.map(String).join('.') || '(root)',
        message: issue.code === 'invalid_type' && issue.input === undefined ? 'is required' : issue.message,
      })),
    );
  }
  return result.data;
}
