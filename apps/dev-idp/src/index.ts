import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import Provider from 'oidc-provider';

/**
 * Loopback-only OpenID Connect provider for local development and tests (ADR-0014). It signs in
 * one of a fixed list of synthetic accounts after an explicit choice on its own page. It never
 * asserts a second factor (amr is always ["pwd"]), so MFA-gated actions stay closed against it.
 * It refuses any non-loopback bind address and must never be deployed.
 */

export interface DevAccount {
  id: string;
  email: string;
  name: string;
  emailVerified?: boolean;
}

export interface DevClient {
  clientId: string;
  redirectUris: string[];
  /** Default true. Tests set false to emulate an IdP that omits `auth_time`. */
  requireAuthTime?: boolean;
}

export interface DevIdpOptions {
  host?: string;
  port?: number;
  accounts: DevAccount[];
  clients: DevClient[];
}

export interface DevIdp {
  issuer: string;
  close(): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const ACCOUNT_ID = /^[A-Za-z0-9._-]{1,64}$/;
const INTERACTION = /^\/interaction\/([A-Za-z0-9_-]{1,64})(\/login)?$/;
const MAX_FORM_BYTES = 4096;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_FORM_BYTES) {
        reject(new Error('form too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
  });
}

function reply(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.statusCode = status;
  res.setHeader('content-type', type);
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-security-policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
  res.end(body);
}

export async function startDevIdp(options: DevIdpOptions): Promise<DevIdp> {
  const host = options.host ?? '127.0.0.1';
  if (!LOOPBACK.has(host)) throw new Error('the dev IdP binds only to a loopback address');
  for (const account of options.accounts) {
    if (!ACCOUNT_ID.test(account.id)) throw new Error('invalid dev account id');
  }
  const accounts = new Map(options.accounts.map((a) => [a.id, a]));

  const server = createServer();
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, host, resolve));
  const { port } = server.address() as AddressInfo;
  const issuer = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;

  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const provider = new Provider(issuer, {
    clients: options.clients.map((c) => ({
      client_id: c.clientId,
      redirect_uris: c.redirectUris,
      response_types: ['code'],
      grant_types: ['authorization_code'],
      token_endpoint_auth_method: 'none',
      id_token_signed_response_alg: 'ES256',
      // The API requires auth_time in every ID token (MFA step-up freshness).
      require_auth_time: c.requireAuthTime ?? true,
    })),
    jwks: { keys: [{ ...privateKey.export({ format: 'jwk' }), use: 'sig', alg: 'ES256', kid: 'dev-1' }] },
    cookies: { keys: [randomBytes(32).toString('base64url')] },
    claims: { openid: ['sub'], email: ['email', 'email_verified'], profile: ['name'] },
    features: { devInteractions: { enabled: false } },
    interactions: { url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
    findAccount: (_ctx, id) => {
      const account = accounts.get(id);
      if (!account) return undefined;
      return {
        accountId: id,
        claims: () => ({
          sub: id,
          email: account.email,
          email_verified: account.emailVerified ?? true,
          name: account.name,
        }),
      };
    },
  });
  // Provider-internal errors stay in this process; tests assert on HTTP outcomes.
  provider.on('server_error', () => undefined);
  const handle = provider.callback();

  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const match = INTERACTION.exec(path);
    if (!match) {
      handle(req, res);
      return;
    }
    void (async () => {
      try {
        const details = await provider.interactionDetails(req, res);
        if (details.uid !== match[1]) {
          reply(res, 400, 'interaction mismatch');
          return;
        }
        if (req.method === 'GET' && match[2] === undefined) {
          const buttons = [...accounts.values()]
            .map(
              (a) =>
                `<button name="account" value="${escapeHtml(a.id)}">${escapeHtml(a.name)} &lt;${escapeHtml(a.email)}&gt;</button>`,
            )
            .join('<br>');
          reply(
            res,
            200,
            `<!doctype html><title>Dev sign-in</title><p>Development identity provider. Not for real accounts.</p>` +
              `<form method="post" action="/interaction/${escapeHtml(details.uid)}/login">${buttons}</form>`,
            'text/html; charset=utf-8',
          );
          return;
        }
        if (req.method === 'POST' && match[2] === '/login') {
          const form = await readForm(req);
          const accountId = form.get('account') ?? '';
          if (!accounts.has(accountId)) {
            reply(res, 400, 'unknown account');
            return;
          }
          const clientId = typeof details.params.client_id === 'string' ? details.params.client_id : '';
          const scope = typeof details.params.scope === 'string' ? details.params.scope : 'openid';
          const grant = new provider.Grant({ accountId, clientId });
          grant.addOIDCScope(scope);
          const grantId = await grant.save();
          await provider.interactionFinished(
            req,
            res,
            {
              login: { accountId, amr: ['pwd'], acr: 'urn:saas:dev:pwd' },
              consent: { grantId },
            },
            { mergeWithLastSubmission: false },
          );
          return;
        }
        reply(res, 405, 'method not allowed');
      } catch {
        reply(res, 400, 'interaction failed');
      }
    })();
  });

  return {
    issuer,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}
