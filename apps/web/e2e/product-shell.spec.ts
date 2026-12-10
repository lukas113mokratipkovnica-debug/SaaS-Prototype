// The product shell against a mocked API at the browser boundary: every request the UI makes goes
// through the real contracts (responses are parsed with them), and the assertions check what a user
// sees and which headers the server must receive (CSRF token and Idempotency-Key on every write).
import { expect, test, type Page, type Request } from '@playwright/test';

const TENANT = '0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a';
const WORKSPACE = '6f1c6a2e-1b7d-4c1e-9a55-2f3a4b5c6d7e';
const CSRF = 'csrf-test-token-value';
const NOW = new Date().toISOString();

interface Reply {
  status: number;
  body: unknown;
}
type Handler = (request: Request, url: URL) => Reply | Promise<Reply>;

/** Route /v1 requests by method and path pattern; unmatched requests fail the test loudly. */
async function mockApi(page: Page, routes: [string, RegExp, Handler][]): Promise<void> {
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const match = routes.find(([method, pattern]) => method === request.method() && pattern.test(url.pathname));
    if (!match) {
      await route.fulfill({ status: 599, contentType: 'application/json', body: '{"unmocked":true}' });
      throw new Error(`unmocked ${request.method()} ${url.pathname}`);
    }
    const reply = await match[2](request, url);
    await route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
}

const me = {
  user: {
    id: TENANT,
    displayName: 'Ana Owner',
    email: 'ana@example.test',
    emailVerified: true,
    isPlatformAdmin: false,
  },
  session: { id: WORKSPACE, authTime: NOW, mfa: false },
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
  templates: [{ templateId: 'tpl.retail', version: '1.0.0', name: 'Retail' }],
  plans: [{ planKey: 'starter', name: 'Starter' }],
};
const error = (code: string, message: string) => ({
  error: { code, message, correlationId: 'corr-test-0001' },
});

test('signed-out visitors are offered sign-in', async ({ page }) => {
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, () => ({ status: 401, body: error('unauthenticated', 'Sign in required.') })],
  ]);
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/v1/auth/login');
});

test('the catalog lists the modules the server returns, with a caption for assistive technology', async ({ page }) => {
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, () => ({ status: 200, body: me })],
    [
      'GET',
      /^\/v1\/catalog\/modules$/,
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

test('an owner creates a workspace with CSRF and Idempotency-Key headers and follows it to ready', async ({ page }) => {
  let createHeaders: Record<string, string> = {};
  let createBody: Record<string, unknown> = {};
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, () => ({ status: 200, body: me })],
    ['GET', /^\/v1\/workspaces$/, () => ({ status: 200, body: ownerWorkspaces })],
    ['GET', /^\/v1\/catalog\/offers$/, () => ({ status: 200, body: offers })],
    [
      'POST',
      /^\/v1\/provisioning\/workspaces$/,
      (request) => {
        createHeaders = request.headers();
        createBody = request.postDataJSON() as Record<string, unknown>;
        return {
          status: 200,
          body: {
            workspaceId: createBody.workspaceId,
            status: 'succeeded',
            attempts: 1,
            completedSteps: ['workspace', 'modules', 'readiness'],
          },
        };
      },
    ],
    [
      'GET',
      /^\/v1\/provisioning\/workspaces\/[0-9a-f-]{36}$/,
      (_request, url) => ({
        status: 200,
        body: {
          workspaceId: url.pathname.split('/').pop(),
          status: 'succeeded',
          attempts: 1,
          completedSteps: ['workspace', 'modules', 'readiness'],
        },
      }),
    ],
  ]);
  await page.goto('/onboarding');
  await page.getByLabel('Workspace name').fill('Operations');
  await page.getByLabel('Workspace address (slug)').fill('operations');
  await page.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page).toHaveURL(/\/onboarding\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('status')).toHaveText('Ready');
  expect(createHeaders['x-csrf-token']).toBe(CSRF);
  expect(createHeaders['idempotency-key']).toMatch(/^key-/);
  expect(createBody).toMatchObject({
    tenantId: TENANT,
    planKey: 'starter',
    templateId: 'tpl.retail',
    templateVersion: '1.0.0',
  });
  await expect(page.getByRole('link', { name: 'Manage the workspace modules' })).toBeVisible();
});

test('a member who is not an owner is told that only owners can add workspaces', async ({ page }) => {
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, () => ({ status: 200, body: me })],
    [
      'GET',
      /^\/v1\/workspaces$/,
      () => ({ status: 200, body: { items: [{ ...ownerWorkspaces.items[0], role: 'manager' }] } }),
    ],
    ['GET', /^\/v1\/catalog\/offers$/, () => ({ status: 200, body: offers })],
  ]);
  await page.goto('/onboarding');
  await expect(page.getByRole('alert')).toHaveText('Only an organization owner can add a workspace.');
  await expect(page.getByRole('button', { name: 'Create workspace' })).toHaveCount(0);
});

test('a failed setup shows the failed step and a retry brings the workspace to ready', async ({ page }) => {
  let retried = false;
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, () => ({ status: 200, body: me })],
    [
      'GET',
      /^\/v1\/provisioning\/workspaces\/[0-9a-f-]{36}$/,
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
  await expect(page.getByRole('alert')).toContainText('modules');
  await page.getByRole('button', { name: 'Retry setup' }).click();
  await expect(page.getByRole('status')).toHaveText('Ready');
});

test('disabling a module sends an idempotent request and shows the new status', async ({ page }) => {
  let status = 'active';
  let postHeaders: Record<string, string> = {};
  await mockApi(page, [
    ['GET', /^\/v1\/me$/, () => ({ status: 200, body: me })],
    [
      'GET',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules$`),
      () => ({ status: 200, body: { items: [{ moduleId: 'mod.customers', version: '1.2.0', status, config: {} }] } }),
    ],
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/disable$`),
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
    ['GET', /^\/v1\/me$/, () => ({ status: 200, body: me })],
    [
      'GET',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules$`),
      () => ({
        status: 200,
        body: { items: [{ moduleId: 'mod.customers', version: '1.2.0', status: 'active', config: {} }] },
      }),
    ],
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/disable$`),
      () => ({ status: 409, body: error('conflict', 'The request conflicts with the current state.') }),
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  await page.getByRole('button', { name: 'Disable mod.customers' }).click();
  await expect(page.getByRole('alert')).toHaveText('The request conflicts with the current state.');
});
