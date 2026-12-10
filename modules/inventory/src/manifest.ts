import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Stock Management (#25, ADR-0020). Every statement is derived from this
 * package's code (`index.ts`) and `database/migrations`. The manifest REQUESTS grants; the role
 * table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides at runtime until the
 * registry takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.stock-management',
    version: '0.1.0',
    name: 'Stock Management',
    owner: 'Platform team',
    category: 'capability.operations.stock',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-inventory', path: 'modules/inventory' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Track stock levels with an immutable movement ledger; orders consume and return stock through this module, and low stock is surfaced as draft replenishment suggestions.',
    entities: [
      {
        name: 'Stock item',
        description: 'A stocked good with unit, on-hand projection, reorder threshold and quantity.',
        sourceOfTruth: true,
      },
      {
        name: 'Stock movement',
        description: 'One append-only ledger entry (receipt, order consumption or reversal, adjustment, correction).',
        sourceOfTruth: true,
      },
    ],
    invariants: [
      'The movement ledger is append-only; a mistake is corrected by a compensating movement, never an edit or delete.',
      'on_hand is a projection written in the same transaction as each movement and equals the ledger sum (reconcileStock reports any difference).',
      'Stock cannot go negative unless the item explicitly allows it, which needs operations.configure.',
      'The last unit can be taken only once: the decrement is conditional and serializes concurrent orders.',
      'Order consumption and reversal are idempotent per order and stock item (unique index).',
      'A correction negates exactly one earlier movement, at most once; order movements are reversed by cancelling the order.',
      'Quantities are integers in base units (pcs, g or ml) and the stock level stays within one quadrillion.',
      'Replenishment suggestions are drafts: nothing is ordered from a supplier and no money moves.',
    ],
    stateMachines: [],
    money: 'none',
    time: 'none',
    units: ['pcs', 'g', 'ml'],
  },
  data: {
    tables: [
      {
        name: 'app.stock_items',
        classification: 'internal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.stock_movements',
        classification: 'internal',
        retention: 'Immutable ledger; never edited or deleted by the module',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220091000_mod_catalog_inventory.sql', '20261220094000_mod_f3_hardening.sql'],
  },
  api: {
    routes: [],
    events: { emits: ['stock_item.created.v1', 'stock.moved.v1', 'stock.below_threshold.v1'], consumes: [] },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'inventory.read',
        description: 'Read stock levels, movements and replenishment suggestions',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'inventory.manage',
        description: 'Record receipts, adjustments and corrections',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'shift_lead',
      },
      {
        key: 'operations.configure',
        description: 'Change operations settings, opening hours and bookable resources',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'manager',
      },
    ],
    defaultGrants: {
      owner: ['inventory.read', 'inventory.manage', 'operations.configure'],
      manager: ['inventory.read', 'inventory.manage', 'operations.configure'],
      shift_lead: ['inventory.read', 'inventory.manage'],
      operator: ['inventory.read'],
      support_readonly: ['inventory.read'],
    },
    approvals: [],
    auditEvents: [
      'stock_item.created',
      'stock.receipt',
      'stock.adjustment',
      'stock.correction',
      'stock.order_consumption',
      'stock.order_reversal',
      'stock.below_threshold',
    ],
    sideEffects: [],
  },
  workflow: { notApplicable: 'Commands run synchronously in one transaction; there is no background workflow.' },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [],
    conflicts: [],
    capabilities: { provides: ['capability.operations.stock'], requires: [] },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'ledger_reconciliation',
        description: 'reconcileStock lists items whose on_hand differs from the ledger sum; any result is an incident.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module is not enabled for a workspace its commands are refused with module_not_enabled; data is kept. Orders that consume stock are refused too.',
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
      'tests/integration/f3/isolation.test.ts',
      'tests/integration/f3/hardening.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
