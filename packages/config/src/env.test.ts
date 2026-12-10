import { describe, expect, it } from 'vitest';
import { ConfigError, describeConfig, isLoopbackHost, loadConfig, parseDatabaseUrl, redactUrl } from './index.js';

// Synthetic test values only. The password string is used to prove it never leaks.
const PASSWORD = 'not-a-real-password-123';
const RUNTIME_URL = `postgres://app_runtime:${PASSWORD}@localhost:5432/saas_dev`;
const WORKER_URL = `postgres://app_worker:${PASSWORD}@localhost:5432/saas_dev`;
const MIGRATOR_URL = `postgres://app_migrator:${PASSWORD}@localhost:5432/saas_dev`;
const PROD_URL = `postgres://app_runtime:${PASSWORD}@db.internal.example:5432/saas?sslmode=verify-full`;
const PROD = { APP_ENV: 'production', NODE_ENV: 'production' } as const;
const LOCAL = { APP_ENV: 'local' } as const;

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
    const config = loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL });
    expect(config).toMatchObject({ APP_ENV: 'local', NODE_ENV: 'development', LOG_LEVEL: 'info', API_PORT: 3000 });
  });

  it('keeps the incident intake closed by default and never reports its token', () => {
    const closed = loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, ALERT_WEBHOOK_TOKEN: '' });
    expect(closed).toMatchObject({ WORKER_HTTP_HOST: '127.0.0.1', WORKER_HTTP_PORT: 3100 });
    expect(closed.ALERT_WEBHOOK_TOKEN).toBeUndefined();
    const short = expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, ALERT_WEBHOOK_TOKEN: 'short-token-value' }),
      'ALERT_WEBHOOK_TOKEN',
    );
    expect(short.message).not.toContain('short-token-value');
    const token = 'a'.repeat(31) + 'Z';
    const open = loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, ALERT_WEBHOOK_TOKEN: token });
    expect(open.ALERT_WEBHOOK_TOKEN).toBe(token);
    expect(JSON.stringify(describeConfig(open))).not.toContain(token);
    expect(describeConfig(open)).toMatchObject({ ALERT_WEBHOOK_TOKEN_SET: true });
  });

  it('keeps the metrics route closed by default and never reports its token', () => {
    const closed = loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, METRICS_TOKEN: '' });
    expect(closed.METRICS_TOKEN).toBeUndefined();
    expect(describeConfig(closed)).toMatchObject({ METRICS_TOKEN_SET: false });
    const short = expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, METRICS_TOKEN: 'short-metrics-value' }),
      'METRICS_TOKEN',
    );
    expect(short.message).not.toContain('short-metrics-value');
    const token = 'm'.repeat(31) + 'Q';
    const open = loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, METRICS_TOKEN: token });
    expect(open.METRICS_TOKEN).toBe(token);
    expect(JSON.stringify(describeConfig(open))).not.toContain(token);
    expect(describeConfig(open)).toMatchObject({ METRICS_TOKEN_SET: true });
  });

  it('refuses one token for both internal routes, without printing it', () => {
    const token = 'k'.repeat(31) + 'R';
    const error = expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, ALERT_WEBHOOK_TOKEN: token, METRICS_TOKEN: token }),
      'METRICS_TOKEN',
    );
    expect(error.message).toContain('must differ from ALERT_WEBHOOK_TOKEN');
    expect(error.message).not.toContain(token);
  });

  it('requires APP_ENV explicitly', () => {
    const error = expectConfigError(() => loadConfig({ DATABASE_URL: RUNTIME_URL }), 'APP_ENV');
    expect(error.message).toContain('is required');
  });

  it('requires DATABASE_URL and treats empty strings as unset', () => {
    const error = expectConfigError(() => loadConfig({ ...LOCAL, DATABASE_URL: '' }), 'DATABASE_URL');
    expect(error.message).toContain('is required');
  });

  it('rejects non-postgres URLs', () => {
    expectConfigError(() => loadConfig({ ...LOCAL, DATABASE_URL: 'mysql://u:p@localhost/db' }), 'DATABASE_URL');
  });

  it('requires the exact role for each URL', () => {
    for (const user of ['postgres', 'app_migrator', 'app_runtime_x', 'App_Runtime']) {
      expectConfigError(
        () => loadConfig({ ...LOCAL, DATABASE_URL: `postgres://${user}:${PASSWORD}@localhost/db` }),
        'DATABASE_URL',
      );
    }
    expectConfigError(() => loadConfig({ ...LOCAL, DATABASE_URL: 'postgres://localhost/db' }), 'DATABASE_URL');
    expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, DATABASE_MIGRATION_URL: RUNTIME_URL }),
      'DATABASE_MIGRATION_URL',
    );
    expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, DATABASE_WORKER_URL: RUNTIME_URL }),
      'DATABASE_WORKER_URL',
    );
  });

  it('rejects query parameters that change the role, host or session', () => {
    for (const query of ['user=postgres', 'host=/tmp', 'options=-c%20role%3Dpostgres', 'port=1', 'sslmode=no-verify']) {
      expectConfigError(() => loadConfig({ ...LOCAL, DATABASE_URL: `${RUNTIME_URL}?${query}` }), 'DATABASE_URL');
    }
    expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: `${RUNTIME_URL}?sslmode=disable&sslmode=require` }),
      'DATABASE_URL',
    );
  });

  it('rejects URLs whose parsing could differ from the driver', () => {
    for (const url of [
      `postgres://app_runtime:p w@localhost/db`,
      `postgres://app_runtime:%zz@localhost/db`,
      'postgres://app_runtime@/db',
    ]) {
      expectConfigError(() => loadConfig({ ...LOCAL, DATABASE_URL: url }), 'DATABASE_URL');
    }
  });

  it('accepts separate runtime, worker and migration roles locally', () => {
    const config = loadConfig({
      ...LOCAL,
      DATABASE_URL: RUNTIME_URL,
      DATABASE_WORKER_URL: WORKER_URL,
      DATABASE_MIGRATION_URL: MIGRATOR_URL,
    });
    expect(config.DATABASE_MIGRATION_URL).toBe(MIGRATOR_URL);
    expect(config.DATABASE_WORKER_URL).toBe(WORKER_URL);
  });

  it('enforces variables a process requires', () => {
    expectConfigError(
      () => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL }, { require: ['DATABASE_WORKER_URL'] }),
      'DATABASE_WORKER_URL',
    );
  });

  it('rejects invalid ports and unknown environments', () => {
    expectConfigError(() => loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, API_PORT: '70000' }), 'API_PORT');
    expectConfigError(() => loadConfig({ DATABASE_URL: RUNTIME_URL, APP_ENV: 'prod' }), 'APP_ENV');
  });

  describe('deployed environments', () => {
    it('accepts a hardened production configuration', () => {
      const config = loadConfig({ ...PROD, DATABASE_URL: PROD_URL });
      expect(config.APP_ENV).toBe('production');
    });

    it('keeps the internal server on loopback once a token opens it', () => {
      const token = 'p'.repeat(31) + 'S';
      // Every interface, an empty host and a routable address are refused; 0.0.0.0 and :: are not loopback here.
      for (const host of ['0.0.0.0', '::', '[::]', '10.0.0.5', 'worker.internal.example']) {
        const error = expectConfigError(
          () => loadConfig({ ...PROD, DATABASE_URL: PROD_URL, METRICS_TOKEN: token, WORKER_HTTP_HOST: host }),
          'WORKER_HTTP_HOST',
        );
        expect(error.message).not.toContain(token);
      }
      expectConfigError(
        () => loadConfig({ ...PROD, DATABASE_URL: PROD_URL, ALERT_WEBHOOK_TOKEN: token, WORKER_HTTP_HOST: '0.0.0.0' }),
        'WORKER_HTTP_HOST',
      );
      for (const host of ['127.0.0.1', '::1', '[::1]', 'localhost']) {
        const config = loadConfig({ ...PROD, DATABASE_URL: PROD_URL, METRICS_TOKEN: token, WORKER_HTTP_HOST: host });
        expect(config.WORKER_HTTP_HOST).toBe(host);
      }
      // Without a token nothing listens, so the address does not matter; locally any address is allowed.
      expect(loadConfig({ ...PROD, DATABASE_URL: PROD_URL, WORKER_HTTP_HOST: '0.0.0.0' }).WORKER_HTTP_HOST).toBe(
        '0.0.0.0',
      );
      expect(
        loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, METRICS_TOKEN: token, WORKER_HTTP_HOST: '0.0.0.0' })
          .WORKER_HTTP_HOST,
      ).toBe('0.0.0.0');
    });

    it('requires NODE_ENV=production', () => {
      expectConfigError(() => loadConfig({ APP_ENV: 'production', DATABASE_URL: PROD_URL }), 'NODE_ENV');
    });

    it('requires sslmode=verify-full', () => {
      for (const mode of ['', '?sslmode=require', '?sslmode=verify-ca']) {
        const url = PROD_URL.replace('?sslmode=verify-full', mode);
        expectConfigError(
          () => loadConfig({ APP_ENV: 'staging', NODE_ENV: 'production', DATABASE_URL: url }),
          'DATABASE_URL',
        );
      }
    });

    it('rejects loopback databases', () => {
      for (const host of ['localhost', '127.0.0.2', '[::1]', 'db.localhost']) {
        expectConfigError(
          () =>
            loadConfig({ ...PROD, DATABASE_URL: `postgres://app_runtime:${PASSWORD}@${host}/db?sslmode=verify-full` }),
          'DATABASE_URL',
        );
      }
    });

    it('applies the same rules to the worker URL', () => {
      expectConfigError(
        () => loadConfig({ ...PROD, DATABASE_URL: PROD_URL, DATABASE_WORKER_URL: WORKER_URL }),
        'DATABASE_WORKER_URL',
      );
    });

    it('rejects migrator credentials in a service process', () => {
      expectConfigError(
        () =>
          loadConfig({
            ...PROD,
            DATABASE_URL: PROD_URL,
            DATABASE_MIGRATION_URL: PROD_URL.replace('app_runtime', 'app_migrator'),
          }),
        'DATABASE_MIGRATION_URL',
      );
    });
  });
});

describe('parseDatabaseUrl', () => {
  it('returns the role, host and database', () => {
    expect(parseDatabaseUrl('postgresql://app%5Fruntime:x@db.example:5432/saas?sslmode=verify-full')).toEqual({
      user: 'app_runtime',
      host: 'db.example',
      database: 'saas',
      sslmode: 'verify-full',
    });
  });

  it('recognises loopback hosts', () => {
    expect(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0', 'a.localhost', ''].every(isLoopbackHost)).toBe(true);
    expect(['db.example', '10.0.0.1', 'localhost.example'].some(isLoopbackHost)).toBe(false);
  });
});

describe('redaction', () => {
  it('removes passwords from URLs', () => {
    expect(redactUrl(RUNTIME_URL)).not.toContain(PASSWORD);
    expect(redactUrl(RUNTIME_URL)).toContain('app_runtime:***@');
  });

  it('redacts query values other than known-safe ones', () => {
    const redacted = redactUrl(
      `${RUNTIME_URL}?sslmode=verify-full&sslkey=/secrets/${PASSWORD}.key&password=${PASSWORD}`,
    );
    expect(redacted).not.toContain(PASSWORD);
    expect(redacted).toContain('sslmode=verify-full');
  });

  it('fully redacts unparsable input', () => {
    expect(redactUrl(`not a url ${PASSWORD}`)).toBe('***');
  });

  it('produces a log-safe config summary', () => {
    const summary = describeConfig(
      loadConfig({ ...LOCAL, DATABASE_URL: RUNTIME_URL, DATABASE_MIGRATION_URL: MIGRATOR_URL }),
    );
    expect(JSON.stringify(summary)).not.toContain(PASSWORD);
    expect(summary.DATABASE_MIGRATION_URL_SET).toBe(true);
    expect(summary.DATABASE_WORKER_URL_SET).toBe(false);
  });
});
