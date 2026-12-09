import { describe, expect, it } from 'vitest';
import { ConfigError, describeConfig, loadConfig, redactUrl } from './index.js';

// Synthetic test values only. The password string is used to prove it never leaks.
const PASSWORD = 'not-a-real-password-123';
const RUNTIME_URL = `postgres://app_runtime:${PASSWORD}@localhost:5432/saas_dev`;
const MIGRATOR_URL = `postgres://app_migrator:${PASSWORD}@localhost:5432/saas_dev`;
const PROD_URL = `postgres://app_runtime:${PASSWORD}@db.internal.example:5432/saas?sslmode=verify-full`;

function expectConfigError(fn: () => unknown, variable: string): ConfigError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    const configError = error as ConfigError;
    expect(configError.variables).toContain(variable);
    expect(configError.message).not.toContain(PASSWORD);
    return configError;
  }
  throw new Error('expected loadConfig to throw');
}

describe('loadConfig', () => {
  it('applies safe defaults for local development', () => {
    const config = loadConfig({ DATABASE_URL: RUNTIME_URL });
    expect(config).toMatchObject({ APP_ENV: 'local', NODE_ENV: 'development', LOG_LEVEL: 'info', API_PORT: 3000 });
  });

  it('requires DATABASE_URL and treats empty strings as unset', () => {
    const error = expectConfigError(() => loadConfig({ DATABASE_URL: '' }), 'DATABASE_URL');
    expect(error.message).toContain('is required');
  });

  it('rejects non-postgres URLs', () => {
    expectConfigError(() => loadConfig({ DATABASE_URL: 'mysql://u:p@localhost/db' }), 'DATABASE_URL');
  });

  it('rejects superuser or anonymous database roles', () => {
    expectConfigError(
      () => loadConfig({ DATABASE_URL: `postgres://postgres:${PASSWORD}@localhost/db` }),
      'DATABASE_URL',
    );
    expectConfigError(() => loadConfig({ DATABASE_URL: 'postgres://localhost/db' }), 'DATABASE_URL');
  });

  it('rejects a migration URL that reuses the runtime role', () => {
    expectConfigError(
      () => loadConfig({ DATABASE_URL: RUNTIME_URL, DATABASE_MIGRATION_URL: RUNTIME_URL }),
      'DATABASE_MIGRATION_URL',
    );
  });

  it('accepts separate runtime and migration roles locally', () => {
    const config = loadConfig({ DATABASE_URL: RUNTIME_URL, DATABASE_MIGRATION_URL: MIGRATOR_URL });
    expect(config.DATABASE_MIGRATION_URL).toBe(MIGRATOR_URL);
  });

  it('rejects invalid ports and unknown environments', () => {
    expectConfigError(() => loadConfig({ DATABASE_URL: RUNTIME_URL, API_PORT: '70000' }), 'API_PORT');
    expectConfigError(() => loadConfig({ DATABASE_URL: RUNTIME_URL, APP_ENV: 'prod' }), 'APP_ENV');
  });

  describe('deployed environments', () => {
    it('accepts a hardened production configuration', () => {
      const config = loadConfig({ APP_ENV: 'production', NODE_ENV: 'production', DATABASE_URL: PROD_URL });
      expect(config.APP_ENV).toBe('production');
    });

    it('requires NODE_ENV=production', () => {
      expectConfigError(() => loadConfig({ APP_ENV: 'production', DATABASE_URL: PROD_URL }), 'NODE_ENV');
    });

    it('requires TLS to the database', () => {
      const url = PROD_URL.replace('?sslmode=verify-full', '');
      expectConfigError(
        () => loadConfig({ APP_ENV: 'staging', NODE_ENV: 'production', DATABASE_URL: url }),
        'DATABASE_URL',
      );
    });

    it('rejects localhost databases', () => {
      expectConfigError(
        () =>
          loadConfig({ APP_ENV: 'production', NODE_ENV: 'production', DATABASE_URL: `${RUNTIME_URL}?sslmode=require` }),
        'DATABASE_URL',
      );
    });

    it('rejects migrator credentials in the runtime process', () => {
      expectConfigError(
        () =>
          loadConfig({
            APP_ENV: 'production',
            NODE_ENV: 'production',
            DATABASE_URL: PROD_URL,
            DATABASE_MIGRATION_URL: PROD_URL.replace('app_runtime', 'app_migrator'),
          }),
        'DATABASE_MIGRATION_URL',
      );
    });
  });
});

describe('redaction', () => {
  it('removes passwords from URLs', () => {
    expect(redactUrl(RUNTIME_URL)).not.toContain(PASSWORD);
    expect(redactUrl(RUNTIME_URL)).toContain('app_runtime:***@');
  });

  it('fully redacts unparsable input', () => {
    expect(redactUrl(`not a url ${PASSWORD}`)).toBe('***');
  });

  it('produces a log-safe config summary', () => {
    const summary = describeConfig(loadConfig({ DATABASE_URL: RUNTIME_URL, DATABASE_MIGRATION_URL: MIGRATOR_URL }));
    expect(JSON.stringify(summary)).not.toContain(PASSWORD);
    expect(summary.DATABASE_MIGRATION_URL_SET).toBe(true);
  });
});
