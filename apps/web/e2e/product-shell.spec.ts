// The product shell, built for production, against a mocked API at the browser boundary. Every mocked
// body is checked against the shared contract before it is served, so a mock can never drift from
// the server. The assertions check what a user sees, which headers the server receives (CSRF token
// and Idempotency-Key on every write) and the page's Content-Security-Policy.
import {
  CatalogPage,
  ErrorBody,
  MeResponse,
  ModuleStateResponse,
  MyWorkspacesResponse,
  OffersPage,
  ProvisioningStatusResponse,
  WorkspaceModulesPage,
} from '@saas/contracts';
import { expect, test, type Page, type Request } from '@playwright/test';
import type { z } from 'zod';

const TENANT = '0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a';
const WORKSPACE = '6f1c6a2e-1b7d-4c1e-9a55-2f3a4b5c6d7e';
const USER = '3a2b1c0d-9e8f-4a6b-8c5d-4e3f2a1b0c9d';
const SESSION = '7b6a5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
const CSRF = 'csrf-test-token-value';
const NOW = new Date().toISOString();

interface Reply {
  status: number;
  body: unknown;
}
type Handler = (request: Request, url: URL) => Reply | Promise<Reply>;
/** Method, path pattern, the contract of a successful body, and the handler. */
type Route = [string, RegExp, z.ZodType, Handler];

/**
 * Route /v1 requests by method and path. A 2xx body must match the route's contract and an error
 * body must match ErrorBody; unmatched requests fail the test loudly.
 */
async function mockApi(page: Page, routes: Route[]): Promise<void> {
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const match = routes.find(([method, pattern]) => method === request.method() && pattern.test(url.pathname));
    if (!match) {
      await route.fulfill({ status: 599, contentType: 'application/json', body: '{"unmocked":true}' });
      throw new Error(`unmocked ${request.method()} ${url.pathname}`);
    }
    const [, , schema, handler] = match;
    const reply = await handler(request, url);
    (reply.status < 300 ? schema : ErrorBody).parse(reply.body);
    await route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
}

const me = {
  user: { id: USER, displayName: 'Ana Owner', email: 'ana@example.test', emailVerified: true, isPlatformAdmin: false },
  session: { id: SESSION, authTime: NOW, mfa: false },
  csrfToken: CSRF,
};
const ownerWorkspaces = {
  items: [
    {
      tenantId: TENANT,
      tenantName: 'Acme',
      workspaceId: WORKSPACE,
      workspaceName: 'HQ',
      workspaceSlug: 'hq',
      role: 'owner',
    },
  ],
};
const offers = {
  plans: [
    {
      planKey: 'starter',
      name: 'Starter',
      modules: ['mod.customers'],
      quotas: [{ quotaKey: 'orders.monthly', limit: 500 }],
    },
  ],
  templates: [
    {
      templateId: 'tpl.retail',
      version: '1.0.0',
      name: 'Retail',
      modules: [{ moduleId: 'mod.customers', versionRange: '^1.0.0' }],
    },
  ],
};
const error = (code: string, message: string) => ({ error: { code, message, correlationId: 'corr-test-0001' } });
const signedIn: Route = ['GET', /^\/v1\/me$/, MeResponse, () => ({ status: 200, body: me })];

test('every page carries a nonce-based Content-Security-Policy without eval', async ({ page }) => {
  await mockApi(page, [signedIn]);
  const first = await page.goto('/');
  const second = await page.goto('/');
  const policy = first?.headers()['content-security-policy'] ?? '';
  expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(policy).not.toContain('unsafe-eval');
  expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
  expect(policy).toContain("frame-ancestors 'none'");
  // A fresh nonce per page view.
  expect(second?.headers()['content-security-policy']).not.toBe(policy);
});

test('signed-out visitors are offered sign-in', async ({ page }) => {
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, MeResponse, () => ({ status: 401, body: error('unauthenticated', 'Sign in required.') })],
  ]);
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/v1/auth/login');
});

test('the catalog lists the modules the server returns, with a caption for assistive technology', async ({ page }) => {
  await mockApi(page, [
    signedIn,
    [
      'GET',
      /^\/v1\/catalog\/modules$/,
      CatalogPage,
      () => ({
        status: 200,
        body: {
          items: [
            {
              moduleId: 'mod.customers',
              name: 'Customer profiles',
              category: 'capability.customers',
              kind: 'vertical',
              version: '1.2.0',
              status: 'available',
            },
          ],
        },
      }),
    ],
  ]);
  await page.goto('/catalog');
  const table = page.getByRole('table', { name: 'Available modules' });
  await expect(table.getByRole('row', { name: /Customer profiles/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /1\.2\.0/ })).toBeVisible();
});

test('a response that breaks the contract shows an error instead of loading forever', async ({ page }) => {
  await page.route('**/v1/catalog/modules', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"items":[{"moduleId":"not a module"}]}' }),
  );
  await page.goto('/catalog');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The module catalog could not be loaded.');
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('an owner creates a workspace with CSRF and Idempotency-Key headers and follows it to ready', async ({ page }) => {
  let createHeaders: Record<string, string> = {};
  let createBody: Record<string, unknown> = {};
  let offersTenant: string | null = null;
  const succeeded = (workspaceId: unknown) => ({
    status: 200,
    body: { workspaceId, status: 'succeeded', attempts: 1, completedSteps: ['workspace', 'modules', 'readiness'] },
  });
  await mockApi(page, [
    signedIn,
    ['GET', /^\/v1\/workspaces$/, MyWorkspacesResponse, () => ({ status: 200, body: ownerWorkspaces })],
    [
      'GET',
      /^\/v1\/catalog\/offers$/,
      OffersPage,
      (_request, url) => {
        offersTenant = url.searchParams.get('tenantId');
        return { status: 200, body: offers };
      },
    ],
    [
      'POST',
      /^\/v1\/provisioning\/workspaces$/,
      ProvisioningStatusResponse,
      (request) => {
        createHeaders = request.headers();
        createBody = request.postDataJSON() as Record<string, unknown>;
        return succeeded(createBody.workspaceId);
      },
    ],
    [
      'GET',
      /^\/v1\/provisioning\/workspaces\/[0-9a-f-]{36}$/,
      ProvisioningStatusResponse,
      (_request, url) => succeeded(url.pathname.split('/').pop()),
    ],
  ]);
  await page.goto('/onboarding');
  await page.getByLabel('Workspace name').fill('Operations');
  await page.getByLabel('Workspace address (slug)').fill('operations');
  await page.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page).toHaveURL(/\/onboarding\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('status')).toHaveText('Ready');
  expect(offersTenant).toBe(TENANT);
  expect(createHeaders['x-csrf-token']).toBe(CSRF);
  expect(createHeaders['idempotency-key']).toMatch(/^key-/);
  expect(createBody).toMatchObject({
    tenantId: TENANT,
    name: 'Operations',
    slug: 'operations',
    planKey: 'starter',
    templateId: 'tpl.retail',
    templateVersion: '1.0.0',
  });
  await expect(page.getByRole('link', { name: 'Manage the workspace modules' })).toBeVisible();
});

test('an organization with no templates or plans cannot submit, and is told why', async ({ page }) => {
  await mockApi(page, [
    signedIn,
    ['GET', /^\/v1\/workspaces$/, MyWorkspacesResponse, () => ({ status: 200, body: ownerWorkspaces })],
    ['GET', /^\/v1\/catalog\/offers$/, OffersPage, () => ({ status: 200, body: { plans: [], templates: [] } })],
  ]);
  await page.goto('/onboarding');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'No templates or plans are available for this organization yet.',
  );
  await expect(page.getByRole('button', { name: 'Create workspace' })).toBeDisabled();
});

test('a member who is not an owner is told that only owners can add workspaces', async ({ page }) => {
  await mockApi(page, [
    signedIn,
    [
      'GET',
      /^\/v1\/workspaces$/,
      MyWorkspacesResponse,
      () => ({ status: 200, body: { items: [{ ...ownerWorkspaces.items[0], role: 'manager' }] } }),
    ],
  ]);
  await page.goto('/onboarding');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Only an organization owner can add a workspace.');
  await expect(page.getByRole('button', { name: 'Create workspace' })).toHaveCount(0);
});

test('a failed setup shows the failed step and a retry brings the workspace to ready', async ({ page }) => {
  let retried = false;
  await mockApi(page, [
    signedIn,
    [
      'GET',
      /^\/v1\/provisioning\/workspaces\/[0-9a-f-]{36}$/,
      ProvisioningStatusResponse,
      () =>
        retried
          ? {
              status: 200,
              body: {
                workspaceId: WORKSPACE,
                status: 'succeeded',
                attempts: 2,
                completedSteps: ['workspace', 'modules', 'readiness'],
              },
            }
          : {
              status: 200,
              body: {
                workspaceId: WORKSPACE,
                status: 'failed',
                attempts: 1,
                completedSteps: ['workspace'],
                failedStep: 'modules',
              },
            },
    ],
    [
      'POST',
      /^\/v1\/provisioning\/workspaces\/[0-9a-f-]{36}\/retry$/,
      ProvisioningStatusResponse,
      () => {
        retried = true;
        return {
          status: 200,
          body: { workspaceId: WORKSPACE, status: 'running', attempts: 2, completedSteps: ['workspace'] },
        };
      },
    ],
  ]);
  await page.goto(`/onboarding/${WORKSPACE}`);
  await expect(page.getByRole('status')).toHaveText('Setup failed');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('modules');
  await page.getByRole('button', { name: 'Retry setup' }).click();
  await expect(page.getByRole('status')).toHaveText('Ready');
});

test('disabling a module sends an idempotent request and shows the new status', async ({ page }) => {
  let status = 'active';
  let postHeaders: Record<string, string> = {};
  await mockApi(page, [
    signedIn,
    [
      'GET',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules$`),
      WorkspaceModulesPage,
      () => ({ status: 200, body: { items: [{ moduleId: 'mod.customers', version: '1.2.0', status, config: {} }] } }),
    ],
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/disable$`),
      ModuleStateResponse,
      (request) => {
        postHeaders = request.headers();
        status = 'disabled';
        return { status: 200, body: { module: 'mod.customers', status: 'disabled' } };
      },
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  await page.getByRole('button', { name: 'Disable mod.customers' }).click();
  await expect(page.getByRole('table').getByRole('cell', { name: 'disabled', exact: true })).toBeVisible();
  expect(postHeaders['x-csrf-token']).toBe(CSRF);
  expect(postHeaders['idempotency-key']).toMatch(/^key-/);
});

test('a refused change shows the server message, not an internal reason', async ({ page }) => {
  await mockApi(page, [
    signedIn,
    [
      'GET',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules$`),
      WorkspaceModulesPage,
      () => ({
        status: 200,
        body: { items: [{ moduleId: 'mod.customers', version: '1.2.0', status: 'active', config: {} }] },
      }),
    ],
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/disable$`),
      ModuleStateResponse,
      () => ({ status: 409, body: error('conflict', 'The request conflicts with the current state.') }),
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  await page.getByRole('button', { name: 'Disable mod.customers' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The request conflicts with the current state.');
});
