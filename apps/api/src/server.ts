import { ConfigError, describeConfig } from '@saas/config';
import { createPool } from '@saas/db';
import { buildApp } from './app.js';
import { productionBusinessModules } from './business.js';
import { allowInsecureIssuer, loadApiConfig } from './config.js';
import { createOidcLogin } from './oidc.js';

/** Process entry point: validate configuration, connect as app_runtime, listen, drain on SIGTERM. */
async function main(): Promise<void> {
  const config = loadApiConfig();
  const pool = createPool(config.DATABASE_URL, { applicationName: 'saas-api' });
  const oidc = createOidcLogin({
    issuer: new URL(config.OIDC_ISSUER),
    clientId: config.OIDC_CLIENT_ID,
    clientSecret: config.OIDC_CLIENT_SECRET,
    redirectUri: new URL('/v1/auth/callback', config.API_PUBLIC_ORIGIN).toString(),
    allowInsecure: allowInsecureIssuer(config),
  });
  // The F3 business modules, each behind the F2 production entitlement gate.
  const app = await buildApp({ config, pool, oidc, modules: productionBusinessModules() });
  app.log.info({ config: describeConfig(config) }, 'starting');
  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await pool.end();
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
}

main().catch((error: unknown) => {
  // Configuration errors carry variable names only; never print values.
  console.error(error instanceof ConfigError ? error.message : 'api failed to start');
  if (!(error instanceof ConfigError)) console.error(error);
  process.exitCode = 1;
});
