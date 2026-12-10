import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Orders (#19, ADR-0020). Every statement is derived from this package's
 * code (`index.ts`, `state.ts`), `database/migrations` and `apps/api/src/business.ts`. The manifest
 * REQUESTS grants; the role table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides
 * at runtime until the registry takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.orders',
    version: '0.1.0',
    name: 'Orders',
    owner: 'Platform team',
    category: 'capability.commerce.orders',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-orders', path: 'modules/orders' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Single source of truth for customer orders, from submission to fulfilment: price snapshots, a state machine with a customer-visible timeline, and stock consumption on confirmation. Orders are not paid online; no money moves.',
    entities: [
      {
        name: 'Order',
        description: 'An order with a sequential number per workspace, status, currency and total in minor units.',
        sourceOfTruth: true,
      },
      {
        name: 'Order line',
        description: 'Item, SKU and name snapshot, unit price, quantity and line total of one order.',
        sourceOfTruth: true,
      },
      {
        name: 'Order status change',
        description: 'Append-only, customer-visible timeline entry.',
        sourceOfTruth: true,
      },
      {
        name: 'Catalogue item, customer profile and stock item',
        description: 'Read through the catalogue, customer and stock module interfaces, never their tables.',
        sourceOfTruth: false,
      },
    ],
    invariants: [
      'Only active products of the workspace currency can be ordered; a line never exceeds the item limit, and an order has at most the configured number of lines.',
      'Prices are copied into the order lines when it is placed; later catalogue changes never reprice it.',
      'Line total equals unit price times quantity and the order total is their sum, all in integer minor units.',
      'If the caller sends the total it saw and prices changed, the order is refused (price_changed); there is no silent repricing.',
      'A customer orders only for their own profile and only inside the order opening hours of the workspace time zone; staff order for any active customer.',
      'Stock is consumed when the order is confirmed and returned when a stock-consuming order is cancelled; a confirmation without enough stock fails as a whole.',
      'A customer may only cancel their own order while it is submitted; staff must give a reason to reject or cancel.',
      'Transitions need the expected version; a concurrent change is a conflict.',
      'Order status changes and in-app notifications to the customer are written in the same transaction; no external message is sent.',
    ],
    stateMachines: [
      {
        entity: 'Order',
        states: ['submitted', 'confirmed', 'in_progress', 'completed', 'cancelled', 'rejected'],
        initial: 'submitted',
        terminal: ['completed', 'cancelled', 'rejected'],
        transitions: [
          { from: 'submitted', to: 'confirmed', action: 'confirm' },
          { from: 'submitted', to: 'rejected', action: 'reject' },
          { from: 'confirmed', to: 'in_progress', action: 'start' },
          { from: 'in_progress', to: 'completed', action: 'complete' },
          { from: 'submitted', to: 'cancelled', action: 'cancel' },
          { from: 'confirmed', to: 'cancelled', action: 'cancel' },
          { from: 'in_progress', to: 'cancelled', action: 'cancel' },
        ],
      },
    ],
    money: 'integer_minor_units',
    time: 'utc_with_workspace_time_zone',
    units: [],
  },
  data: {
    tables: [
      {
        name: 'app.orders',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.order_items',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.order_status_changes',
        classification: 'internal',
        retention: 'Append-only timeline; kept while the workspace exists',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.order_counters',
        classification: 'internal',
        retention: 'One row per workspace holding the last order number',
        exportable: false,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220092000_mod_orders_bookings.sql'],
  },
  api: {
    routes: [
      { method: 'POST', path: '/', permission: 'workspace_member', idempotent: true },
      { method: 'GET', path: '/', permission: 'orders.read', idempotent: true },
      { method: 'GET', path: '/mine', permission: 'orders.read_own', idempotent: true },
      { method: 'GET', path: '/:orderId', permission: 'workspace_member', idempotent: true },
      { method: 'GET', path: '/:orderId/timeline', permission: 'workspace_member', idempotent: true },
      { method: 'POST', path: '/:orderId/transitions', permission: 'workspace_member', idempotent: true },
    ],
    events: { emits: ['order.submitted.v1', 'order.status_changed.v1'], consumes: [] },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'orders.read',
        description: 'Read all orders of the workspace (operational queue)',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'orders.manage',
        description: 'Create orders for customers and move orders through their lifecycle',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'orders.place_own',
        description: 'Place orders as the signed-in customer',
        access: 'write',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      },
      {
        key: 'orders.read_own',
        description: 'Read own orders as the signed-in customer',
        access: 'read',
        audience: 'customer',
        confidential: false,
        minimumStaffRole: 'owner',
      },
    ],
    defaultGrants: {
      owner: ['orders.read', 'orders.manage'],
      manager: ['orders.read', 'orders.manage'],
      shift_lead: ['orders.read', 'orders.manage'],
      operator: ['orders.read', 'orders.manage'],
      customer: ['orders.place_own', 'orders.read_own'],
      support_readonly: ['orders.read'],
    },
    approvals: [],
    auditEvents: ['order.submitted', 'order.status_changed'],
    sideEffects: [],
  },
  workflow: {
    notApplicable:
      'Placement, confirmation and stock consumption run synchronously in one transaction; there is no background workflow.',
  },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [
      { module: 'mod.digital-catalogue', range: '^0.1.0' },
      { module: 'mod.customer-profiles', range: '^0.1.0' },
      { module: 'mod.stock-management', range: '^0.1.0' },
    ],
    conflicts: [],
    capabilities: {
      provides: ['capability.commerce.orders'],
      requires: ['capability.commerce.catalogue', 'capability.customers.profiles', 'capability.operations.stock'],
    },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'open_order_queue',
        description: 'openOrderCounts reports submitted, confirmed and in-progress orders waiting for staff.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module (or the catalogue it prices from) is not enabled for a workspace, order commands are refused with module_not_enabled; existing orders and their data are kept.',
    upgrade: {
      strategy: 'additive',
      notes: 'Additive migrations only; no data rewrite. A changed manifest is a new version.',
    },
    runbook: 'docs/HANDOFF.md',
  },
  governance: {
    license: 'UNLICENSED',
    risk: 'medium',
    complianceReview: 'required',
    sensitiveActivation: false,
    securityReview: 'requested',
    testEvidence: [
      'tests/integration/f3/catalog-lifecycle.test.ts',
      'modules/orders/src/state.test.ts',
      'tests/integration/f3/orders.test.ts',
      'tests/integration/f3/isolation.test.ts',
      'tests/integration/f3/hardening.test.ts',
      'tests/integration/f3/http.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
