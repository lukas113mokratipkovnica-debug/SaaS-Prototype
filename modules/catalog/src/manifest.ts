import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Digital Catalogue (#20, ADR-0020). Every statement is derived from this
 * package's code (`index.ts`), `database/migrations` and `apps/api/src/business.ts`. The manifest
 * REQUESTS grants; the role table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides
 * at runtime until the registry takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.digital-catalogue',
    version: '0.1.0',
    name: 'Digital Catalogue',
    owner: 'Platform team',
    category: 'capability.commerce.catalogue',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-catalog', path: 'modules/catalog' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Single source of truth for sellable products and bookable services with prices in the workspace currency; other modules read it to price orders and bookings.',
    entities: [
      {
        name: 'Catalogue item',
        description: 'A product or a service with SKU, price, order quantity limit and, for services, a duration.',
        sourceOfTruth: true,
      },
      {
        name: 'Stock item',
        description: 'Optional link to the stock ledger; read through the stock management module, never its tables.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'The SKU is unique per workspace.',
      'Prices are integer minor units in the workspace currency; any other currency is refused.',
      'A service has a duration of 5 to 1440 minutes and never consumes stock; a product has no duration.',
      'A stock link and its units per item are set together, and units per item is a positive integer.',
      'Items change only with the expected version; a concurrent change is a conflict, never a silent overwrite.',
      'Existing orders keep their price snapshot; a price change never reprices them.',
      'Customers and staff without inventory access never see the stock link.',
    ],
    stateMachines: [],
    money: 'integer_minor_units',
    time: 'none',
    units: [],
  },
  data: {
    tables: [
      {
        name: 'app.catalog_items',
        classification: 'internal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220091000_mod_catalog_inventory.sql'],
  },
  api: {
    routes: [
      { method: 'GET', path: '/items', permission: 'catalog.read', idempotent: true },
      { method: 'POST', path: '/items', permission: 'catalog.manage', idempotent: true },
      { method: 'PATCH', path: '/items/:itemId', permission: 'catalog.manage', idempotent: true },
    ],
    events: { emits: ['catalog_item.created.v1', 'catalog_item.updated.v1'], consumes: [] },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'catalog.read',
        description: 'Read active catalogue items',
        access: 'read',
        audience: 'any',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'catalog.manage',
        description: 'Create and change catalogue items and prices',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'manager',
      },
    ],
    defaultGrants: {
      owner: ['catalog.read', 'catalog.manage'],
      manager: ['catalog.read', 'catalog.manage'],
      shift_lead: ['catalog.read'],
      operator: ['catalog.read'],
      customer: ['catalog.read'],
      service_agent: ['catalog.read'],
      support_readonly: ['catalog.read'],
    },
    approvals: [],
    auditEvents: ['catalog_item.created', 'catalog_item.updated'],
    sideEffects: [],
  },
  workflow: { notApplicable: 'Commands run synchronously in one transaction; there is no background workflow.' },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [{ module: 'mod.stock-management', range: '^0.1.0' }],
    conflicts: [],
    capabilities: {
      provides: ['capability.commerce.catalogue'],
      requires: ['capability.operations.stock'],
    },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'tables_reachable',
        description: 'Declared check: the catalogue table answers a workspace-scoped query. No live probe exists yet.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module is not enabled for a workspace its commands are refused with module_not_enabled; data is kept. Orders and bookings that price from the catalogue are refused too.',
    upgrade: {
      strategy: 'additive',
      notes: 'Additive migrations only; no data rewrite. A changed manifest is a new version.',
    },
    runbook: 'docs/HANDOFF.md',
  },
  governance: {
    license: 'UNLICENSED',
    risk: 'low',
    complianceReview: 'not_required',
    sensitiveActivation: false,
    securityReview: 'requested',
    testEvidence: [
      'tests/integration/f3/catalog-lifecycle.test.ts',
      'tests/integration/f3/orders.test.ts',
      'tests/integration/f3/bookings.test.ts',
      'tests/integration/f3/isolation.test.ts',
      'tests/integration/f3/hardening.test.ts',
      'tests/integration/f3/http.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
