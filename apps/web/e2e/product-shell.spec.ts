// The product shell, built for production, against a mocked API at the browser boundary. Every mocked
// body is checked against the shared contract before it is served, so a mock can never drift from
// the server. The assertions check what a user sees, which headers the server receives (CSRF token
// and Idempotency-Key on every write) and the page's Content-Security-Policy.
import {
  CatalogPage,
  ConfigureModuleResponse,
  ErrorBody,
  InstallModulesResponse,
  MeResponse,
  ModuleStateResponse,
  MyWorkspacesResponse,
  OffersPage,
  ProvisioningStatusResponse,
  UpgradeModuleResponse,
  WorkspaceModulesPage,
  WorkspaceResponse,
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

/** The workspace as the caller sees it; only an owner may manage modules. */
const workspaceAs = (role: 'owner' | 'manager'): Route => [
  'GET',
  new RegExp(`^/v1/workspaces/${WORKSPACE}$`),
  WorkspaceResponse,
  () => ({
    status: 200,
    body: {
      tenantId: TENANT,
      workspaceId: WORKSPACE,
      slug: 'hq',
      name: 'HQ',
      version: 1,
      access: { kind: 'member', role },
    },
  }),
];
const catalogEntry = (moduleId: string, name: string, version: string) => ({
  moduleId,
  name,
  category: 'capability.customers',
  kind: 'horizontal' as const,
  version,
  status: 'available' as const,
});
const catalogOf = (items: ReturnType<typeof catalogEntry>[]): Route => [
  'GET',
  /^\/v1\/catalog\/modules$/,
  CatalogPage,
  () => ({ status: 200, body: { items } }),
];
type Item = { moduleId: string; version: string; status: string; config?: Record<string, unknown> };
const installedModules = (items: () => Item[]): Route => [
  'GET',
  new RegExp(`^/v1/workspaces/${WORKSPACE}/modules$`),
  WorkspaceModulesPage,
  () => ({ status: 200, body: { items: items() } }),
];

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
    workspaceAs('owner'),
    catalogOf([]),
    installedModules(() => [{ moduleId: 'mod.customers', version: '1.2.0', status, config: {} }]),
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
    workspaceAs('owner'),
    catalogOf([]),
    installedModules(() => [{ moduleId: 'mod.customers', version: '1.2.0', status: 'active', config: {} }]),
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

test('an owner installs a module from the catalog and sees what changed', async ({ page }) => {
  let installed: Item[] = [{ moduleId: 'mod.customers', version: '1.2.0', status: 'active', config: {} }];
  let sent: unknown = null;
  let headers: Record<string, string> = {};
  await mockApi(page, [
    signedIn,
    workspaceAs('owner'),
    catalogOf([catalogEntry('mod.customers', 'Customers', '1.2.0'), catalogEntry('mod.orders', 'Orders', '1.0.0')]),
    installedModules(() => installed),
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/install$`),
      InstallModulesResponse,
      (request) => {
        sent = request.postDataJSON();
        headers = request.headers();
        installed = [...installed, { moduleId: 'mod.orders', version: '1.0.0', status: 'active', config: {} }];
        return { status: 200, body: { changed: ['mod.orders'], replayed: false } };
      },
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  // An installed module is not offered again.
  const choice = page.getByRole('combobox', { name: 'Module' });
  await expect(choice.getByRole('option')).toHaveText(['Choose a module', 'Orders (1.0.0)']);
  await expect(page.getByRole('button', { name: 'Install' })).toBeDisabled();
  await choice.selectOption('mod.orders');
  await page.getByRole('button', { name: 'Install' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Installed: mod.orders.');
  await expect(page.getByRole('cell', { name: 'mod.orders', exact: true })).toBeVisible();
  await expect(page.getByText('Every available module is already installed.')).toBeVisible();
  expect(sent).toEqual({ modules: [{ module: 'mod.orders' }] });
  expect(headers['x-csrf-token']).toBe(CSRF);
  expect(headers['idempotency-key']).toMatch(/^key-/);
});

test('an upgrade is offered only for a newer release of the same major, and reports removed settings', async ({
  page,
}) => {
  let version = '1.2.0';
  let sent: unknown = null;
  await mockApi(page, [
    signedIn,
    workspaceAs('owner'),
    catalogOf([catalogEntry('mod.customers', 'Customers', '1.3.0'), catalogEntry('mod.orders', 'Orders', '2.0.0')]),
    installedModules(() => [
      { moduleId: 'mod.customers', version, status: 'active', config: { legacy: true } },
      { moduleId: 'mod.orders', version: '1.0.0', status: 'active', config: {} },
    ]),
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/upgrade$`),
      UpgradeModuleResponse,
      (request) => {
        sent = request.postDataJSON();
        version = '1.3.0';
        return { status: 200, body: { module: 'mod.customers', version: '1.3.0', removedOverrides: ['legacy'] } };
      },
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  // A new major is a different module contract: never offered as an upgrade.
  await expect(page.getByRole('button', { name: /Upgrade to .* mod\.orders/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Upgrade to 1.3.0 mod.customers' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    'mod.customers now runs version 1.3.0. Settings the new version no longer has were removed: legacy.',
  );
  expect(sent).toEqual({ toVersion: '1.3.0' });
  await expect(page.getByRole('button', { name: /Upgrade to .* mod\.customers/ })).toHaveCount(0);
});

test('settings are edited as JSON; invalid input never reaches the server, and server refusals are shown', async ({
  page,
}) => {
  const bodies: unknown[] = [];
  await mockApi(page, [
    signedIn,
    workspaceAs('owner'),
    catalogOf([]),
    installedModules(() => [
      { moduleId: 'mod.customers', version: '1.2.0', status: 'active', config: { greeting: 'Hi' } },
    ]),
    [
      'PUT',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/configuration$`),
      ConfigureModuleResponse,
      (request) => {
        const body = request.postDataJSON() as { overrides: Record<string, unknown> };
        bodies.push(body);
        if ('unknown' in body.overrides) {
          return { status: 400, body: error('validation_failed', 'The configuration is invalid.') };
        }
        return { status: 200, body: { module: 'mod.customers', config: body.overrides } };
      },
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  await page.getByRole('button', { name: 'Settings mod.customers' }).click();
  const editor = page.getByRole('textbox', { name: /Enter only the settings you change/ });
  await expect(editor).toHaveValue(JSON.stringify({ greeting: 'Hi' }, null, 2));

  await editor.fill('[1, 2]');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Enter the settings as a JSON object, for example {"name": "value"}.',
  );
  await expect(editor).toHaveAttribute('aria-invalid', 'true');
  expect(bodies).toEqual([]);

  await editor.fill('{"unknown": 1}');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The configuration is invalid.');

  await editor.fill('{"greeting": "Hello"}');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Settings for mod.customers were saved.');
  await expect(editor).toHaveCount(0);
  expect(bodies).toEqual([{ overrides: { unknown: 1 } }, { overrides: { greeting: 'Hello' } }]);
});

test('retiring a module asks first; cancel sends nothing, confirm retires it', async ({ page }) => {
  let status = 'disabled';
  let posts = 0;
  await mockApi(page, [
    signedIn,
    workspaceAs('owner'),
    catalogOf([]),
    installedModules(() => [{ moduleId: 'mod.customers', version: '1.2.0', status, config: {} }]),
    [
      'POST',
      new RegExp(`^/v1/workspaces/${WORKSPACE}/modules/mod\\.customers/retire$`),
      ModuleStateResponse,
      () => {
        posts += 1;
        status = 'retired';
        return { status: 200, body: { module: 'mod.customers', status: 'retired' } };
      },
    ],
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  await page.getByRole('button', { name: 'Retire mod.customers' }).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(posts).toBe(0);
  await page.getByRole('button', { name: 'Retire mod.customers' }).click();
  await page.getByRole('button', { name: 'Retire module' }).click();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('mod.customers is now retired.');
  await expect(page.getByRole('table').getByRole('cell', { name: 'retired', exact: true })).toBeVisible();
  // A retired module has no further actions.
  await expect(page.getByRole('table').getByRole('button')).toHaveCount(0);
  expect(posts).toBe(1);
});

test('a member who is not an owner sees the modules read-only and the catalog is not requested', async ({ page }) => {
  let catalogAsked = false;
  await mockApi(page, [
    signedIn,
    workspaceAs('manager'),
    [
      'GET',
      /^\/v1\/catalog\/modules$/,
      CatalogPage,
      () => {
        catalogAsked = true;
        return { status: 200, body: { items: [] } };
      },
    ],
    installedModules(() => [{ moduleId: 'mod.customers', version: '1.2.0', status: 'active' }]),
  ]);
  await page.goto(`/workspaces/${WORKSPACE}/modules`);
  await expect(page.getByText('Only a workspace owner can change modules.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'mod.customers', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Add a module' })).toHaveCount(0);
  expect(catalogAsked).toBe(false);
});

test('a second click after a lost response resumes the same workspace; editing the form starts afresh', async ({
  page,
}) => {
  const attempts: { workspaceId: unknown; slug: unknown; key: string | undefined }[] = [];
  await mockApi(page, [
    signedIn,
    ['GET', /^\/v1\/workspaces$/, MyWorkspacesResponse, () => ({ status: 200, body: ownerWorkspaces })],
    ['GET', /^\/v1\/catalog\/offers$/, OffersPage, () => ({ status: 200, body: offers })],
    [
      'POST',
      /^\/v1\/provisioning\/workspaces$/,
      ProvisioningStatusResponse,
      (request) => {
        const body = request.postDataJSON() as Record<string, unknown>;
        attempts.push({ workspaceId: body.workspaceId, slug: body.slug, key: request.headers()['idempotency-key'] });
        // The gateway lost the first two answers; the server may already have started the run.
        if (attempts.length < 3) {
          return { status: 503, body: error('service_unavailable', 'The service is unavailable. Try again.') };
        }
        return {
          status: 200,
          body: { workspaceId: body.workspaceId, status: 'running', attempts: 1, completedSteps: [] },
        };
      },
    ],
    [
      'GET',
      /^\/v1\/provisioning\/workspaces\/[0-9a-f-]{36}$/,
      ProvisioningStatusResponse,
      (_request, url) => ({
        status: 200,
        body: { workspaceId: url.pathname.split('/').pop(), status: 'succeeded', attempts: 1, completedSteps: [] },
      }),
    ],
  ]);
  await page.goto('/onboarding');
  await page.getByLabel('Workspace name').fill('Operations');
  await page.getByLabel('Workspace address (slug)').fill('operations');
  const create = page.getByRole('button', { name: 'Create workspace' });
  await create.click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The service is unavailable. Try again.');
  await create.click();
  await expect.poll(() => attempts.length).toBe(2);
  // Same form, same request: the server resumes the run instead of refusing a second workspace.
  expect(attempts[1]).toEqual(attempts[0]);

  await page.getByLabel('Workspace address (slug)').fill('operations-2');
  await create.click();
  await expect(page).toHaveURL(/\/onboarding\/[0-9a-f-]{36}$/);
  expect(attempts[2]?.slug).toBe('operations-2');
  expect(attempts[2]?.workspaceId).not.toBe(attempts[0]?.workspaceId);
  expect(attempts[2]?.key).not.toBe(attempts[0]?.key);
});

test('a workspace address that is not a workspace id is refused without calling the API', async ({ page }) => {
  const called: string[] = [];
  await page.route('**/v1/**', async (route) => {
    called.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status: 599, contentType: 'application/json', body: '{}' });
  });
  await page.goto(`/workspaces/${encodeURIComponent('../me')}/modules`);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This workspace was not found.');
  await page.goto(`/onboarding/${encodeURIComponent('../../v1/me')}`);
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  expect(called).toEqual([]);
});
