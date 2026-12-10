import type { ModuleManifestInput } from '@saas/module-sdk';

/**
 * Module SDK manifest of Customer Profiles (#08, ADR-0020). Every statement is derived from this
 * package's code (`index.ts`), `database/migrations` and `apps/api/src/business.ts`. The manifest
 * REQUESTS grants; the role table in `@saas/module-kernel` (MODULE_ROLE_PERMISSIONS) still decides
 * at runtime until the registry takes over (a unit test in `@saas/module-catalog` keeps both equal).
 */
export const MANIFEST = {
  manifestVersion: 1,
  identity: {
    id: 'mod.customer-profiles',
    version: '0.1.0',
    name: 'Customer Profiles',
    owner: 'Platform team',
    category: 'capability.customers.profiles',
    kind: 'horizontal',
    industries: ['*'],
    provenance: { origin: 'first_party', package: '@saas/mod-customer-profiles', path: 'modules/customers' },
    status: 'tested',
  },
  domain: {
    purpose:
      'Single source of truth for the people a workspace serves: contact details, reminder consent and internal staff notes. Other modules resolve who a customer is through this interface.',
    entities: [
      {
        name: 'Customer profile',
        description: 'Display name, optional email and phone, reminder consent and an optional link to a portal login.',
        sourceOfTruth: true,
      },
      {
        name: 'Customer note',
        description: 'Internal or private staff note about a customer.',
        sourceOfTruth: true,
      },
    ],
    invariants: [
      'A portal login has at most one profile per workspace.',
      'Only a customer account creates its own profile; staff create profiles for customers without a login.',
      'Reminder consent is explicit and defaults to false.',
      'Notes are staff-only; private notes are visible only to their author (row level security).',
      'Note text is personal data and is never copied into audit metadata or outbox events.',
      'Profiles change only with the expected version.',
    ],
    stateMachines: [],
    money: 'none',
    time: 'none',
    units: [],
  },
  data: {
    tables: [
      {
        name: 'app.customer_profiles',
        classification: 'personal',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
      {
        name: 'app.customer_notes',
        classification: 'sensitive',
        retention: 'Kept while the workspace exists; no retention or erasure job yet',
        exportable: true,
        deletion: 'with_workspace',
      },
    ],
    migrations: ['20261220090000_mod_operations_settings_customers.sql'],
  },
  api: {
    routes: [
      { method: 'GET', path: '/me', permission: 'workspace_member', idempotent: true },
      { method: 'PUT', path: '/me', permission: 'workspace_member', idempotent: true },
      { method: 'GET', path: '/', permission: 'customers.read', idempotent: true },
      { method: 'POST', path: '/', permission: 'customers.manage', idempotent: true },
    ],
    events: {
      emits: ['customer.created.v1', 'customer.updated.v1', 'customer.note_added.v1'],
      consumes: [],
    },
  },
  ui: { notApplicable: 'No user interface exists yet; the web application starts in a later phase.' },
  policy: {
    permissions: [
      {
        key: 'customers.read',
        description: 'Read customer profiles',
        access: 'read',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'operator',
      },
      {
        key: 'customers.manage',
        description: 'Create and change customer profiles',
        access: 'write',
        audience: 'staff',
        confidential: false,
        minimumStaffRole: 'shift_lead',
      },
      {
        key: 'customers.notes',
        description: 'Write and read internal notes about customers and bookings',
        access: 'write',
        audience: 'staff',
        confidential: true,
        minimumStaffRole: 'operator',
      },
    ],
    defaultGrants: {
      owner: ['customers.read', 'customers.manage', 'customers.notes'],
      manager: ['customers.read', 'customers.manage', 'customers.notes'],
      shift_lead: ['customers.read', 'customers.manage', 'customers.notes'],
      operator: ['customers.read', 'customers.notes'],
      support_readonly: ['customers.read'],
    },
    approvals: [],
    auditEvents: ['customer.created', 'customer.updated', 'customer.note_added'],
    sideEffects: [],
  },
  workflow: { notApplicable: 'Commands run synchronously in one transaction; there is no background workflow.' },
  intelligence: { notApplicable: 'No assistant tools yet; assistant access arrives through the F4 gateway.' },
  configuration: { fields: [] },
  dependencies: {
    engine: '^1.0.0',
    requires: [],
    conflicts: [],
    capabilities: { provides: ['capability.customers.profiles'], requires: [] },
  },
  operations: {
    quotas: [],
    health: [
      {
        key: 'tables_reachable',
        description: 'Declared check: the profile tables answer a workspace-scoped query. No live probe exists yet.',
      },
    ],
    resources: 'light',
    degradation:
      'When the module is not enabled for a workspace its commands are refused with module_not_enabled; data is kept. Orders, bookings and chat that resolve customers through it are refused too.',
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
      'tests/integration/f3/orders.test.ts',
      'tests/integration/f3/bookings.test.ts',
      'tests/integration/f3/team.test.ts',
      'tests/integration/f3/isolation.test.ts',
      'tests/integration/f3/hardening.test.ts',
      'tests/integration/f3/http.test.ts',
    ],
  },
} satisfies ModuleManifestInput;
