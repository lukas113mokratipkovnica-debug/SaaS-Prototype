import { startDevIdp } from './index.js';

/**
 * `pnpm --filter @saas/dev-idp start`: local dev IdP with the two fixture organizations' synthetic
 * accounts (scripts/fixtures). Variables: DEV_IDP_PORT (default 4000), DEV_IDP_CLIENT_ID,
 * DEV_IDP_REDIRECT_URI. Refuses to run unless APP_ENV is local or test.
 */
const env = process.env;
if (env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
  console.error('dev IdP runs only with APP_ENV=local or APP_ENV=test');
  process.exit(1);
}
const idp = await startDevIdp({
  port: Number(env.DEV_IDP_PORT ?? '4000'),
  clients: [
    {
      clientId: env.DEV_IDP_CLIENT_ID ?? 'saas-local',
      redirectUris: [env.DEV_IDP_REDIRECT_URI ?? 'http://127.0.0.1:3000/v1/auth/callback'],
    },
  ],
  accounts: [
    { id: 'alpha-owner', email: 'owner@alpha.example', name: 'Alpha Owner' },
    { id: 'alpha-operator', email: 'operator@alpha.example', name: 'Alpha Operator' },
    { id: 'beta-owner', email: 'owner@beta.example', name: 'Beta Owner' },
    { id: 'platform-admin', email: 'admin@platform.example', name: 'Platform Admin' },
  ],
});
console.warn(`dev IdP listening at ${idp.issuer} (development only)`);
const stop = (): void => {
  void idp.close().then(() => process.exit(0));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
